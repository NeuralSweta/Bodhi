process.env.NODE_ENV = "test";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { validateDatasetObject, loadAndValidateDataset } = require("../src/evaluation/datasetSchema");
const {
    computeRetrievalMetrics,
    computeCriteriaCoverage,
    computeEvidenceMatch,
    computeAnswerAndCitationMetrics,
    classifyAnswerQuality,
    aggregateCaseMetrics,
    compareWithBaseline
} = require("../src/evaluation/metrics");
const { parseCitations } = require("../src/modules/mentor/evidenceVerifier.service");
const { formatMarkdownReport, writeReports } = require("../src/evaluation/reportGenerator");
const { resolveRepositoryAndIndex, runBenchmark, selectStratifiedSample, PROMPT_VERSION } = require("../src/evaluation/evalRunner");

describe("RAG Evaluation Framework: Dataset, Metrics, Runner & Reporting", () => {
    it("validates the grounded Bodhi & Passport benchmark dataset and rejects invalid datasets", () => {
        const dataset = loadAndValidateDataset(
            path.resolve(__dirname, "../evaluation/datasets/bodhi-passport.benchmark.json")
        );
        assert.equal(dataset.repositories.length, 2);
        assert.equal(dataset.repositories[0].questions.length, 40);
        assert.equal(dataset.repositories[1].questions.length, 40);

        assert.throws(
            () =>
                validateDatasetObject({
                    name: "Bad",
                    version: "1.0",
                    repositories: [
                        {
                            fullName: "acme/bad",
                            questions: [
                                {
                                    id: "B1",
                                    category: "architecture",
                                    question: "Where is app?",
                                    expectedSourceFiles: [],
                                    expectUnsupported: false
                                }
                            ]
                        }
                    ]
                }),
            /expectedSourceFiles/
        );
    });

    it("handles missing repository and missing activeIndexVersion/chunks safely", async () => {
        const missingRepo = await resolveRepositoryAndIndex(
            { fullName: "acme/missing" },
            { Repository: { findOne: () => ({ lean: async () => null }) } }
        );
        assert.equal(missingRepo.ready, false);
        assert.match(missingRepo.reason, /not found/i);

        const unindexedRepo = await resolveRepositoryAndIndex(
            { fullName: "acme/unindexed" },
            {
                Repository: {
                    findOne: () => ({
                        lean: async () => ({ _id: "r1", fullName: "acme/unindexed", indexingStatus: "completed", activeIndexVersion: null })
                    })
                }
            }
        );
        assert.equal(unindexedRepo.ready, false);
        assert.match(unindexedRepo.reason, /not ready/i);

        let chunkFilter = null;
        const noChunksRepo = await resolveRepositoryAndIndex(
            { fullName: "acme/empty" },
            {
                Repository: {
                    findOne: () => ({
                        lean: async () => ({ _id: "r2", fullName: "acme/empty", indexingStatus: "completed", activeIndexVersion: 3 })
                    })
                },
                CodeChunk: {
                    exists: async (filter) => {
                        chunkFilter = filter;
                        return null;
                    }
                }
            }
        );
        assert.equal(noChunksRepo.ready, false);
        assert.deepEqual(chunkFilter, { repositoryId: "r2", indexVersion: 3 });
    });

    it("calculates deterministic retrieval metrics, evidence match, and separates citation accuracy from answer correctness", () => {
        const rm = computeRetrievalMetrics({
            retrievedPaths: ["README.md", "src/a.js", "src/b.js", "src/a.js"],
            expectedSourceFiles: ["src/a.js", "src/c.js"],
            k: 4
        });
        assert.equal(rm.hitAtK, 1);
        assert.equal(rm.recallAtK, 0.5);
        assert.equal(rm.mrr, 0.5);

        const ev = computeEvidenceMatch(
            [{ symbolName: "startApp", content: "function startApp() { return true; }" }],
            { symbols: ["startApp"], snippets: ["missingSnippet"] }
        );
        assert.equal(ev.score, 0.5);

        // Citation points to expected file, but answer misses expected criteria -> citation=1, criteria=0
        const ansMetrics = computeAnswerAndCitationMetrics({
            questionSpec: {
                expectedSourceFiles: ["src/a.js"],
                expectedAnswerCriteria: ["rateLimit", "express.json"],
                requiresCrossFile: false,
                expectUnsupported: false
            },
            answer: "The configuration is in `src/a.js:1-10`.",
            retrievedSources: [{ path: "src/a.js", startLine: 1, endLine: 10 }],
            verification: {
                overall_status: "verified",
                citation_validity: "valid",
                line_range_validity: "valid",
                claim_support: "supported"
            }
        });
        assert.equal(ansMetrics.citationFileAccuracy, 1);
        assert.equal(ansMetrics.citationEvidenceAccuracy, 1);
        assert.equal(ansMetrics.criteria.score, 0);

        const refusal = computeAnswerAndCitationMetrics({
            questionSpec: { expectedSourceFiles: [], expectedAnswerCriteria: [], expectUnsupported: true },
            answer: "I could not verify any GraphQL resolver in the indexed repository.",
            retrievedSources: [],
            verification: { overall_status: "insufficient_evidence", citation_validity: "none", line_range_validity: "none", claim_support: "insufficient_evidence" }
        });
        assert.equal(refusal.unsupportedRefusal, 1);
    });

    it("enforces repository/index isolation, handles rate-limit retries & failures, and generates JSON/Markdown reports with baseline delta", async () => {
        const dataset = validateDatasetObject({
            name: "Mini Eval",
            version: "1.0.0",
            repositories: [
                {
                    fullName: "acme/one",
                    questions: [
                        {
                            id: "Q1",
                            category: "architecture",
                            question: "Explain app entry",
                            expectedSourceFiles: ["src/app.js"],
                            expectedAnswerCriteria: ["express"]
                        }
                    ]
                },
                {
                    fullName: "acme/two",
                    questions: [
                        {
                            id: "Q2",
                            category: "unsupported",
                            question: "Explain nonexistent billing",
                            expectedSourceFiles: [],
                            expectUnsupported: true
                        }
                    ]
                }
            ]
        });

        const calls = [];
        let q1Attempts = 0;

        const deps = {
            sleep: async () => {},
            Repository: {
                findOne: ({ $or }) => ({
                    lean: async () => {
                        const name = $or[0]?.fullName;
                        return name === "acme/one"
                            ? { _id: "repo-1", fullName: "acme/one", indexingStatus: "completed", activeIndexVersion: 2, indexedCommitSha: "sha1" }
                            : { _id: "repo-2", fullName: "acme/two", indexingStatus: "completed", activeIndexVersion: 5, indexedCommitSha: "sha2" };
                    }
                })
            },
            CodeChunk: {
                exists: async ({ repositoryId, indexVersion }) => ({ _id: `${repositoryId}-v${indexVersion}` })
            },
            MentorConversation: { deleteOne: async () => ({}) },
            sendMentorMessage: async ({ repositoryId, question }) => {
                calls.push({ repositoryId, question });
                if (repositoryId === "repo-1") {
                    q1Attempts += 1;
                    if (q1Attempts === 1) {
                        const err = new Error("Rate limit");
                        err.code = "AI_RATE_LIMIT";
                        err.statusCode = 503;
                        throw err;
                    }
                    return {
                        conversationId: "c1",
                        answer: "Express app is configured in `src/app.js:1-15`.",
                        sources: [{ path: "src/app.js", startLine: 1, endLine: 15 }],
                        verification: { overall_status: "verified", citation_validity: "valid", line_range_validity: "valid", claim_support: "supported" },
                        usage: { total_tokens: 500 }
                    };
                }
                const err = new Error("Provider down");
                err.code = "AI_PROVIDER_ERROR";
                err.statusCode = 502;
                throw err;
            }
        };

        const report = await runBenchmark({
            dataset,
            mode: "full",
            maxRetries: 1,
            retryDelayMs: 10,
            deps
        });

        // Verify repo isolation & retry behavior
        assert.equal(calls.filter((c) => c.repositoryId === "repo-1").length, 2);
        assert.equal(calls.filter((c) => c.repositoryId === "repo-2").length, 1);
        assert.equal(report.summary.counts.passed, 1);
        assert.equal(report.summary.counts.errored, 1);
        assert.equal(report.summary.operational.totalRetries, 1);
        assert.equal(report.summary.operational.totalTokens, 500);

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bodhi-eval-"));
        try {
            const { jsonPath, mdPath } = writeReports({ report, outputDir: tmpDir, prefix: "test" });
            assert.ok(fs.existsSync(jsonPath));
            assert.ok(fs.existsSync(mdPath));
            const md = formatMarkdownReport(report);
            assert.match(md, /Mini Eval/);
            assert.match(md, /acme\/one/);

            const comparison = compareWithBaseline(report.summary, report);
            assert.equal(comparison.deltas.hitRateAtK, 0);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it("supports stratified sampling, checkpoint/resume without rerunning passed cases, bounded backoff, and full provenance", async () => {
        const dataset = validateDatasetObject({
            name: "Resume Eval",
            version: "1.0.0",
            repositories: [
                {
                    fullName: "acme/one",
                    questions: [
                        { id: "R1", category: "architecture", question: "Arch Q1", expectedSourceFiles: ["src/a.js"], expectedAnswerCriteria: ["alpha"] },
                        { id: "R2", category: "file_function", question: "File Q2", expectedSourceFiles: ["src/b.js"], expectedAnswerCriteria: ["beta"] },
                        { id: "R3", category: "unsupported", question: "Missing Q3", expectedSourceFiles: [], expectUnsupported: true }
                    ]
                }
            ]
        });

        const sampled = selectStratifiedSample(dataset.repositories[0].questions, 2);
        assert.equal(sampled.length, 2);
        assert.notEqual(sampled[0].category, sampled[1].category);

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bodhi-ckpt-"));
        const checkpointPath = path.join(tmpDir, "checkpoint.json");
        const sleepDelays = [];
        const calledIds = [];
        let failR2Once = true;

        const baseDeps = {
            sleep: async (ms) => { sleepDelays.push(ms); },
            Repository: {
                findOne: () => ({
                    lean: async () => ({
                        _id: "repo-1",
                        fullName: "acme/one",
                        indexingStatus: "completed",
                        activeIndexVersion: 1,
                        indexedCommitSha: "abc1234"
                    })
                })
            },
            CodeChunk: { exists: async () => ({ _id: "c1" }) },
            MentorConversation: { deleteOne: async () => ({}) },
            sendMentorMessage: async ({ question }) => {
                calledIds.push(question);
                if (question === "File Q2" && failR2Once) {
                    failR2Once = false;
                    const err = new Error("TPM limit");
                    err.code = "AI_RATE_LIMIT";
                    err.statusCode = 503;
                    throw err;
                }
                return {
                    conversationId: "conv-1",
                    provider: "groq",
                    model: "openai/gpt-oss-120b",
                    answer: question.includes("Missing")
                        ? "I could not verify any matching file in the indexed repository."
                        : question === "File Q2"
                            ? "See `src/b.js:1-5` beta."
                            : "See `src/a.js:1-5` alpha.",
                    sources: [{ path: question === "File Q2" ? "src/b.js" : "src/a.js", startLine: 1, endLine: 5 }],
                    verification: {
                        overall_status: question.includes("Missing") ? "insufficient_evidence" : "verified",
                        citation_validity: question.includes("Missing") ? "none" : "valid",
                        line_range_validity: question.includes("Missing") ? "none" : "valid",
                        claim_support: question.includes("Missing") ? "insufficient_evidence" : "supported",
                        warnings: []
                    },
                    usage: { total_tokens: 100 }
                };
            }
        };

        try {
            // Run 1: execute only 1 question, save checkpoint
            const run1 = await runBenchmark({ dataset, mode: "full", maxQuestions: 1, checkpointPath, deps: baseDeps });
            assert.equal(run1.summary.counts.passed, 1);
            assert.equal(run1.cases[0].provider, "groq");
            assert.equal(run1.cases[0].model, "openai/gpt-oss-120b");
            assert.equal(run1.cases[0].promptVersion, PROMPT_VERSION);
            assert.equal(run1.cases[0].commitSha, "abc1234");
            assert.equal(run1.cases[0].objectiveChecks.requiredSourceRetrieved, true);
            assert.equal(run1.cases[0].answerQualityChecks.methodology, "heuristic_requires_manual_or_judge_review");

            // Run 2: resume — should NOT re-run R1, should retry R2 with backoff, and run R3
            calledIds.length = 0;
            const run2 = await runBenchmark({
                dataset,
                mode: "full",
                checkpointPath,
                resume: true,
                maxRetries: 2,
                retryDelayMs: 1000,
                deps: baseDeps
            });
            assert.equal(calledIds.includes("Arch Q1"), false);
            assert.equal(run2.cases[0].resumedFromCheckpoint, true);
            assert.equal(run2.summary.counts.passed, 3);
            assert.deepEqual(sleepDelays, [1000]);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it("rejects shell commands and bare relative imports, resolves unique basenames, and rejects ambiguous basenames", () => {
        const singleMatchSet = new Set(["backend/src/app.js", "lib/authenticator.js"]);
        const citations = parseCitations(
            "Run `node server.js` after importing `../middleware/authenticate`. See `backend/src/app.js:L10-L25` and `authenticator.js` and `missing/file.js`.",
            singleMatchSet
        );
        const paths = citations.map((c) => c.path);
        assert.equal(paths.includes("node server.js"), false);
        assert.equal(paths.includes("../middleware/authenticate"), false);
        assert.ok(paths.includes("backend/src/app.js"));
        assert.ok(paths.includes("lib/authenticator.js"));
        assert.ok(paths.includes("missing/file.js"));

        const ambiguousSet = new Set(["lib/authenticator.js", "alt/authenticator.js"]);
        const ambCitations = parseCitations("See `authenticator.js`.", ambiguousSet);
        assert.equal(ambCitations[0].path, "authenticator.js");
        assert.equal(ambiguousSet.has(ambCitations[0].path), false);
    });

    it("keeps citation denominators consistent for empty/mixed citations and blocks contradictory answers from passing", () => {
        const emptyCase = computeAnswerAndCitationMetrics({
            questionSpec: { expectedSourceFiles: ["a.js"], expectedAnswerCriteria: ["foo"], expectUnsupported: false },
            answer: "The foo function handles requests.",
            retrievedSources: [{ path: "a.js" }],
            verification: { overall_status: "invalid_references", citation_validity: "none", line_range_validity: "not_specified", claim_support: "supported" }
        });
        assert.equal(emptyCase.missingCitation, true);
        assert.equal(emptyCase.citationFileAccuracy, 0);
        assert.equal(emptyCase.citationEvidenceAccuracy, 0);

        const mixedCase = computeAnswerAndCitationMetrics({
            questionSpec: { expectedSourceFiles: ["a.js"], expectedAnswerCriteria: ["foo"], expectUnsupported: false },
            answer: "See `a.js` and `unretrieved.js` for foo.",
            retrievedSources: [{ path: "a.js" }],
            verification: { overall_status: "partially_verified", citation_validity: "mixed", line_range_validity: "valid", claim_support: "partially_supported" }
        });
        assert.equal(mixedCase.citationFileAccuracy, 0.5);
        assert.equal(mixedCase.citationEvidenceAccuracy, 0);

        const qMissing = classifyAnswerQuality({
            questionSpec: { expectedSourceFiles: ["a.js"], expectUnsupported: false },
            retrievalMetrics: { applicable: true, hitAtK: 1 },
            answerMetrics: emptyCase,
            verification: { overall_status: "invalid_references", claim_support: "supported" }
        });
        assert.equal(qMissing.answerQualityStatus, "needs_review");

        const qContra = classifyAnswerQuality({
            questionSpec: { expectedSourceFiles: ["a.js"], expectUnsupported: false },
            retrievalMetrics: { applicable: true, hitAtK: 1 },
            answerMetrics: mixedCase,
            verification: { overall_status: "partially_verified", claim_support: "contradictory" }
        });
        assert.equal(qContra.answerQualityStatus, "needs_review");

        const summary = aggregateCaseMetrics([
            { status: "failed", answerMetrics: emptyCase, needsManualReview: true },
            { status: "failed", answerMetrics: mixedCase, needsManualReview: true },
            { status: "errored", answerMetrics: null, needsManualReview: true }
        ]);
        assert.equal(summary.answerAndGrounding.citationCoverageStats.eligibleCases, 2);
        assert.equal(summary.answerAndGrounding.citationCoverageStats.withMissingCitation, 1);
        assert.equal(summary.answerAndGrounding.citationCoverageStats.excludedCases, 1);
        assert.equal(summary.answerAndGrounding.citationFileAccuracy.denominator, 2);
        assert.equal(summary.answerAndGrounding.citationEvidenceAccuracy.denominator, 2);
    });
});
