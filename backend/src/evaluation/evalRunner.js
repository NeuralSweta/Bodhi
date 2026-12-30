const fs = require("fs");
const path = require("path");
const Repository = require("../models/Repository");
const CodeChunk = require("../models/CodeChunk");
const MentorConversation = require("../models/MentorConversation");
const { retrieveHybridContext } = require("../modules/mentor/hybridRetrieval.service");
const mentorService = require("../modules/mentor/mentor.service");
const {
    computeRetrievalMetrics,
    computeEvidenceMatch,
    computeAnswerAndCitationMetrics,
    classifyAnswerQuality,
    aggregateCaseMetrics,
    compareWithBaseline
} = require("./metrics");

const PROMPT_VERSION = "mentor-v1";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const selectStratifiedSample = (questions = [], targetCount = Infinity) => {
    if (!Number.isFinite(targetCount) || targetCount >= questions.length) {
        return questions;
    }
    const byCategory = new Map();
    for (const q of questions) {
        if (!byCategory.has(q.category)) byCategory.set(q.category, []);
        byCategory.get(q.category).push(q);
    }
    const buckets = Array.from(byCategory.values());
    const picked = [];
    let idx = 0;
    while (picked.length < targetCount && buckets.some((b) => idx < b.length)) {
        for (const b of buckets) {
            if (picked.length >= targetCount) break;
            if (idx < b.length) picked.push(b[idx]);
        }
        idx += 1;
    }
    return picked;
};

const loadCheckpoint = (checkpointPath) => {
    if (!checkpointPath || !fs.existsSync(checkpointPath)) {
        return new Map();
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(checkpointPath, "utf8"));
        const map = new Map();
        for (const item of parsed.cases || []) {
            if (item?.id && (item.status === "passed" || item.status === "failed")) {
                map.set(`${item.repository}::${item.id}`, item);
            }
        }
        return map;
    } catch {
        return new Map();
    }
};

const saveCheckpoint = (checkpointPath, cases) => {
    if (!checkpointPath) return;
    fs.mkdirSync(path.dirname(checkpointPath), { recursive: true });
    fs.writeFileSync(
        checkpointPath,
        JSON.stringify({ updatedAt: new Date().toISOString(), cases }, null, 2),
        "utf8"
    );
};

const resolveRepositoryAndIndex = async (repoSpec, deps = {}) => {
    const RepoModel = deps.Repository || Repository;
    const ChunkModel = deps.CodeChunk || CodeChunk;

    const orClauses = [];
    if (repoSpec.fullName) {
        orClauses.push({ fullName: repoSpec.fullName });
    }
    if (repoSpec.repoUrl) {
        orClauses.push({ repoUrl: repoSpec.repoUrl.replace(/\.git$/i, "").replace(/\/+$/, "") });
    }

    const repo = await RepoModel.findOne({ $or: orClauses }).lean();
    if (!repo) {
        return {
            ready: false,
            repository: null,
            reason: "Repository record not found in MongoDB"
        };
    }

    if (repo.indexingStatus !== "completed" || !repo.activeIndexVersion) {
        return {
            ready: false,
            repository: repo,
            reason: `Repository index not ready (indexingStatus=${repo.indexingStatus}, activeIndexVersion=${repo.activeIndexVersion ?? "none"})`
        };
    }

    const hasChunks = await ChunkModel.exists({
        repositoryId: repo._id,
        indexVersion: repo.activeIndexVersion
    });

    if (!hasChunks) {
        return {
            ready: false,
            repository: repo,
            reason: `No CodeChunks found for activeIndexVersion=${repo.activeIndexVersion}`
        };
    }

    return { ready: true, repository: repo, reason: null };
};

const evaluateSingleQuestion = async ({
    repository,
    questionSpec,
    mode = "retrieval",
    maxRetries = 1,
    retryDelayMs = 45000,
    deps = {}
}) => {
    const retrieveFn = deps.retrieveHybridContext || retrieveHybridContext;
    const sendMentorFn = deps.sendMentorMessage || mentorService.sendMentorMessage;
    const ConvModel = deps.MentorConversation || MentorConversation;
    const sleepFn = deps.sleep || sleep;

    const startedAt = Date.now();
    let retries = 0;

    if (mode === "retrieval") {
        try {
            const retrieved = await retrieveFn(repository, questionSpec.question, {
                mode: questionSpec.mode
            });
            const latencyMs = Date.now() - startedAt;
            const retrievedPaths = (retrieved.sources || []).map((s) => s.path);
            const retrievalMetrics = computeRetrievalMetrics({
                retrievedPaths,
                expectedSourceFiles: questionSpec.expectedSourceFiles,
                k: questionSpec.topK || 8
            });
            const evidenceMatch = computeEvidenceMatch(
                retrieved.selectedChunks || [],
                questionSpec.expectedEvidence
            );

            const failureReasons = [];
            if (retrievalMetrics.applicable && retrievalMetrics.hitAtK === 0) {
                failureReasons.push("No expected source file retrieved in top-K");
            }
            if (evidenceMatch.applicable && evidenceMatch.score === 0) {
                failureReasons.push("No expected symbol/snippet matched in retrieved chunks");
            }

            return {
                id: questionSpec.id,
                repository: repository.fullName,
                repositoryId: String(repository._id),
                activeIndexVersion: repository.activeIndexVersion,
                category: questionSpec.category,
                question: questionSpec.question,
                status: failureReasons.length === 0 ? "passed" : "failed",
                latencyMs,
                retries: 0,
                expectedSourceFiles: questionSpec.expectedSourceFiles,
                retrievedSourceFiles: retrievedPaths,
                retrievedChunkCount: (retrieved.selectedChunks || []).length,
                retrievalMetrics,
                evidenceMatch,
                answerMetrics: null,
                verification: null,
                usage: null,
                needsManualReview: false,
                failureReasons
            };
        } catch (err) {
            return {
                id: questionSpec.id,
                repository: repository.fullName,
                repositoryId: String(repository._id),
                activeIndexVersion: repository.activeIndexVersion,
                category: questionSpec.category,
                question: questionSpec.question,
                status: "errored",
                latencyMs: Date.now() - startedAt,
                retries: 0,
                expectedSourceFiles: questionSpec.expectedSourceFiles,
                retrievedSourceFiles: [],
                retrievedChunkCount: 0,
                retrievalMetrics: null,
                evidenceMatch: null,
                answerMetrics: null,
                verification: null,
                usage: null,
                needsManualReview: true,
                failureReasons: [err?.message || "Retrieval error"]
            };
        }
    }

    // Full mode: retrieval + AI Mentor generation
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            const response = await sendMentorFn({
                repositoryId: String(repository._id),
                question: questionSpec.question,
                mode: questionSpec.mode
            });

            if (response?.conversationId && ConvModel?.deleteOne) {
                await ConvModel.deleteOne({ _id: response.conversationId }).catch(() => {});
            }

            const latencyMs = Date.now() - startedAt;
            const retrievedSources = response.sources || [];
            const retrievedPaths = retrievedSources.map((s) => s.path);
            const retrievalMetrics = computeRetrievalMetrics({
                retrievedPaths,
                expectedSourceFiles: questionSpec.expectedSourceFiles,
                k: questionSpec.topK || 8
            });
            const answerMetrics = computeAnswerAndCitationMetrics({
                questionSpec,
                answer: response.answer || "",
                retrievedSources,
                verification: response.verification || null
            });

            const { answerQualityStatus, reasons: failureReasons } = classifyAnswerQuality({
                questionSpec,
                retrievalMetrics,
                answerMetrics,
                verification: response.verification || null
            });

            const hasFabricatedCitation = answerMetrics.citedFiles.length > answerMetrics.validCitedFiles.length;
            const objectiveChecks = {
                requiredSourceRetrieved: questionSpec.expectUnsupported ? null : retrievalMetrics.hitAtK === 1,
                allCitationsValidOrRetrieved: answerMetrics.citedFiles.length > 0 ? !hasFabricatedCitation : null,
                noFabricatedSourceReference: !hasFabricatedCitation,
                unsupportedQuestionRefused: questionSpec.expectUnsupported ? answerMetrics.unsupportedRefusal === 1 : null,
                citationEvidenceVerified: answerMetrics.citationEvidenceAccuracy === 1
            };
            const answerQualityChecks = {
                methodology: "heuristic_requires_manual_or_judge_review",
                expectedCriteriaCoverage: answerMetrics.criteria.score,
                crossFileReasoningHeuristic: answerMetrics.crossFileSuccess,
                unsupportedClaimsWarningCount: (response.verification?.warnings || []).length,
                verificationStatus: response.verification?.overall_status || null,
                llmJudgeScore: null
            };

            return {
                id: questionSpec.id,
                repository: repository.fullName,
                repositoryId: String(repository._id),
                activeIndexVersion: repository.activeIndexVersion,
                commitSha: repository.indexedCommitSha || null,
                provider: response.provider || null,
                model: response.model || null,
                promptVersion: PROMPT_VERSION,
                category: questionSpec.category,
                question: questionSpec.question,
                operationalStatus: "completed",
                answerQualityStatus,
                status: answerQualityStatus === "passed" ? "passed" : "failed",
                latencyMs,
                retries,
                expectedSourceFiles: questionSpec.expectedSourceFiles,
                expectedEvidence: questionSpec.expectedEvidence || { symbols: [], snippets: [] },
                retrievedSourceFiles: retrievedPaths,
                retrievedChunks: retrievedSources.map((s) => ({
                    path: s.path,
                    startLine: s.startLine ?? null,
                    endLine: s.endLine ?? null,
                    symbolName: s.symbolName || null
                })),
                retrievedChunkCount: retrievedSources.length,
                retrievalMetrics,
                evidenceMatch: null,
                answerMetrics,
                objectiveChecks,
                answerQualityChecks,
                verification: response.verification || null,
                citations: answerMetrics.citedFiles,
                answer: String(response.answer || ""),
                answerPreview: String(response.answer || "").slice(0, 400),
                usage: response.usage || null,
                needsManualReview: answerQualityStatus !== "passed",
                failureReasons
            };
        } catch (err) {
            lastError = err;
            const isRateLimit = err?.code === "AI_RATE_LIMIT" || err?.statusCode === 429 || err?.statusCode === 503;
            if (isRateLimit && attempt < maxRetries) {
                retries += 1;
                const backoffMs = Math.min(retryDelayMs * Math.pow(2, attempt), 90000);
                await sleepFn(backoffMs);
                continue;
            }
            break;
        }
    }

    return {
        id: questionSpec.id,
        repository: repository.fullName,
        repositoryId: String(repository._id),
        activeIndexVersion: repository.activeIndexVersion,
        commitSha: repository.indexedCommitSha || null,
        provider: null,
        model: null,
        promptVersion: PROMPT_VERSION,
        category: questionSpec.category,
        question: questionSpec.question,
        operationalStatus: "errored",
        answerQualityStatus: "not_evaluated",
        status: "errored",
        latencyMs: Date.now() - startedAt,
        retries,
        expectedSourceFiles: questionSpec.expectedSourceFiles,
        expectedEvidence: questionSpec.expectedEvidence || { symbols: [], snippets: [] },
        retrievedSourceFiles: [],
        retrievedChunks: [],
        retrievedChunkCount: 0,
        retrievalMetrics: null,
        evidenceMatch: null,
        answerMetrics: null,
        objectiveChecks: null,
        answerQualityChecks: null,
        verification: null,
        citations: [],
        answer: null,
        usage: null,
        needsManualReview: true,
        failureReasons: [`${lastError?.code || "PROVIDER_ERROR"}: ${lastError?.message || "Mentor request failed"}`]
    };
};

const runBenchmark = async ({
    dataset,
    mode = "retrieval",
    repoFilter = "",
    maxQuestions = Infinity,
    sampleSize = Infinity,
    delayMs = 0,
    maxRetries = 1,
    retryDelayMs = 45000,
    checkpointPath = "",
    resume = false,
    baselineReport = null,
    deps = {}
}) => {
    const sleepFn = deps.sleep || sleep;
    const checkpointMap = resume ? loadCheckpoint(checkpointPath) : new Map();
    const repoSummaries = [];
    const cases = [];
    let executedTotal = 0;

    const matchingRepos = dataset.repositories.filter((r) => {
        const label = r.fullName || r.repoUrl;
        return !repoFilter || label.toLowerCase().includes(repoFilter.toLowerCase());
    });
    const perRepoSample = Number.isFinite(sampleSize) && matchingRepos.length > 0
        ? Math.ceil(sampleSize / matchingRepos.length)
        : Infinity;

    for (const repoSpec of matchingRepos) {
        const label = repoSpec.fullName || repoSpec.repoUrl;
        const resolved = await resolveRepositoryAndIndex(repoSpec, deps);
        if (!resolved.ready) {
            repoSummaries.push({
                fullName: label,
                repositoryId: resolved.repository?._id ? String(resolved.repository._id) : null,
                activeIndexVersion: resolved.repository?.activeIndexVersion ?? null,
                indexedCommitSha: resolved.repository?.indexedCommitSha ?? null,
                status: "skipped",
                reason: resolved.reason
            });

            for (const q of repoSpec.questions) {
                cases.push({
                    id: q.id,
                    repository: label,
                    repositoryId: resolved.repository?._id ? String(resolved.repository._id) : null,
                    activeIndexVersion: resolved.repository?.activeIndexVersion ?? null,
                    category: q.category,
                    question: q.question,
                    status: "skipped",
                    skipReason: resolved.reason,
                    expectedSourceFiles: q.expectedSourceFiles,
                    retrievedSourceFiles: [],
                    failureReasons: []
                });
            }
            continue;
        }

        const repo = resolved.repository;
        repoSummaries.push({
            fullName: repo.fullName,
            repositoryId: String(repo._id),
            activeIndexVersion: repo.activeIndexVersion,
            indexedCommitSha: repo.indexedCommitSha || null,
            status: "evaluated",
            reason: null
        });

        const selectedQuestions = selectStratifiedSample(repoSpec.questions, perRepoSample);
        const selectedIds = new Set(selectedQuestions.map((q) => q.id));

        for (const q of repoSpec.questions) {
            if (!selectedIds.has(q.id)) {
                continue;
            }

            const checkpointKey = `${repo.fullName}::${q.id}`;
            if (checkpointMap.has(checkpointKey)) {
                cases.push({ ...checkpointMap.get(checkpointKey), resumedFromCheckpoint: true });
                continue;
            }

            if (executedTotal >= maxQuestions) {
                cases.push({
                    id: q.id,
                    repository: repo.fullName,
                    repositoryId: String(repo._id),
                    activeIndexVersion: repo.activeIndexVersion,
                    commitSha: repo.indexedCommitSha || null,
                    category: q.category,
                    question: q.question,
                    status: "skipped",
                    skipReason: "Skipped due to --limit / --batch-size cap",
                    expectedSourceFiles: q.expectedSourceFiles,
                    retrievedSourceFiles: [],
                    failureReasons: []
                });
                continue;
            }

            const result = await evaluateSingleQuestion({
                repository: repo,
                questionSpec: q,
                mode,
                maxRetries,
                retryDelayMs,
                deps
            });
            cases.push(result);
            saveCheckpoint(checkpointPath, cases);
            executedTotal += 1;

            if (delayMs > 0 && executedTotal < maxQuestions) {
                await sleepFn(delayMs);
            }
        }
    }

    const summary = aggregateCaseMetrics(cases);
    const baselineComparison = baselineReport ? compareWithBaseline(summary, baselineReport) : null;

    return {
        benchmarkName: dataset.name,
        benchmarkVersion: dataset.version,
        promptVersion: PROMPT_VERSION,
        generatedAt: new Date().toISOString(),
        mode,
        repositories: repoSummaries,
        summary,
        baselineComparison,
        cases
    };
};

module.exports = {
    PROMPT_VERSION,
    selectStratifiedSample,
    resolveRepositoryAndIndex,
    evaluateSingleQuestion,
    runBenchmark
};
