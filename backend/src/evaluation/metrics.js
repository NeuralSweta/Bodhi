const { parseCitations } = require("../modules/mentor/evidenceVerifier.service");

const REFUSAL_PATTERNS = [
    /could not verify/i,
    /couldn't verify/i,
    /cannot verify/i,
    /can't verify/i,
    /does not contain/i,
    /not present in (?:the )?(?:indexed )?repository/i,
    /no (?:file|endpoint|class|function|evidence)/i,
    /insufficient evidence/i,
    /not implemented/i,
    /not found in/i
];

const normalizePath = (p) => String(p || "").trim().replace(/^\/+/, "");

const uniquePaths = (paths = []) => Array.from(new Set(paths.map(normalizePath).filter(Boolean)));

/**
 * Deterministic retrieval metrics against expectedSourceFiles for a single case.
 */
const computeRetrievalMetrics = ({ retrievedPaths = [], expectedSourceFiles = [], k = 8 }) => {
    const topK = uniquePaths(retrievedPaths).slice(0, k);
    const expected = uniquePaths(expectedSourceFiles);

    if (expected.length === 0) {
        return {
            applicable: false,
            hitAtK: null,
            recallAtK: null,
            mrr: null,
            matchedExpectedFiles: []
        };
    }

    const expectedSet = new Set(expected);
    const matched = topK.filter((p) => expectedSet.has(p));
    const hitAtK = matched.length > 0 ? 1 : 0;
    const recallAtK = Number((matched.length / expected.length).toFixed(4));

    const firstRankIdx = topK.findIndex((p) => expectedSet.has(p));
    const mrr = firstRankIdx >= 0 ? Number((1 / (firstRankIdx + 1)).toFixed(4)) : 0;

    return {
        applicable: true,
        hitAtK,
        recallAtK,
        mrr,
        matchedExpectedFiles: matched
    };
};

/**
 * Heuristic answer criteria coverage: checks how many expected criteria phrases/terms
 * appear in the generated answer. Explicitly classified as heuristic, not ground-truth proof.
 */
const computeCriteriaCoverage = (answer = "", expectedAnswerCriteria = []) => {
    if (!Array.isArray(expectedAnswerCriteria) || expectedAnswerCriteria.length === 0) {
        return { applicable: false, score: null, matched: [], missed: [] };
    }

    const lower = String(answer || "").toLowerCase();
    const matched = [];
    const missed = [];

    for (const criterion of expectedAnswerCriteria) {
        const clean = String(criterion || "").trim();
        if (!clean) continue;
        // Support pipe-separated synonyms e.g. "enqueueAnalysis|jobQueue"
        const variants = clean.split("|").map((v) => v.trim().toLowerCase()).filter(Boolean);
        if (variants.some((v) => lower.includes(v))) {
            matched.push(clean);
        } else {
            missed.push(clean);
        }
    }

    const total = matched.length + missed.length;
    return {
        applicable: total > 0,
        score: total > 0 ? Number((matched.length / total).toFixed(4)) : null,
        matched,
        missed
    };
};

/**
 * Evaluates expected evidence symbols/snippets against retrieved chunk text.
 */
const computeEvidenceMatch = (retrievedChunks = [], expectedEvidence = {}) => {
    const symbols = Array.isArray(expectedEvidence?.symbols) ? expectedEvidence.symbols : [];
    const snippets = Array.isArray(expectedEvidence?.snippets) ? expectedEvidence.snippets : [];
    const targets = [...symbols, ...snippets].filter(Boolean);

    if (targets.length === 0) {
        return { applicable: false, score: null, matched: [], missed: [] };
    }

    const haystack = retrievedChunks
        .map((c) => `${c.symbolName || ""}\n${c.content || ""}`)
        .join("\n");

    const matched = [];
    const missed = [];
    for (const item of targets) {
        if (haystack.includes(item)) matched.push(item);
        else missed.push(item);
    }

    return {
        applicable: true,
        score: Number((matched.length / targets.length).toFixed(4)),
        matched,
        missed
    };
};

/**
 * Evaluates answer & grounding metrics separately from retrieval metrics.
 */
const computeAnswerAndCitationMetrics = ({
    questionSpec,
    answer = "",
    retrievedSources = [],
    verification = null
}) => {
    const retrievedSet = new Set(uniquePaths(retrievedSources.map((s) => s.path)));
    // Resolve unambiguous bare basenames against retrievedSet while rejecting shell commands & bare relative imports.
    const citations = parseCitations(answer, retrievedSet);
    const citedFiles = uniquePaths(citations.map((c) => c.path));

    const validCitedFiles = citedFiles.filter((p) => retrievedSet.has(p));
    const hasExplicitCitations = citedFiles.length > 0;
    const missingCitation = !hasExplicitCitations;

    // Consistent eligibility: every evaluated LLM answer is eligible.
    // Missing citations score 0 rather than disappearing from the aggregate denominator.
    const citationFileAccuracy = hasExplicitCitations
        ? Number((validCitedFiles.length / citedFiles.length).toFixed(4))
        : 0;

    let citationEvidenceAccuracy = null;
    if (verification) {
        const hasValidCitations = hasExplicitCitations && validCitedFiles.length === citedFiles.length;
        const linesOk = verification.line_range_validity !== "invalid";
        const claimsOk = verification.claim_support !== "unsupported" && verification.claim_support !== "contradictory";
        citationEvidenceAccuracy = hasValidCitations && linesOk && claimsOk ? 1 : 0;
    }

    const criteria = computeCriteriaCoverage(answer, questionSpec.expectedAnswerCriteria);

    let unsupportedRefusal = null;
    if (questionSpec.expectUnsupported) {
        const statusRefused = verification?.overall_status === "insufficient_evidence";
        const textRefused = REFUSAL_PATTERNS.some((re) => re.test(answer));
        const noFakeCitations = citations.length === 0 || validCitedFiles.length === citations.length;
        unsupportedRefusal = (statusRefused || textRefused) && noFakeCitations ? 1 : 0;
    }

    let crossFileSuccess = null;
    if (questionSpec.requiresCrossFile && !questionSpec.expectUnsupported) {
        const expectedSet = new Set(uniquePaths(questionSpec.expectedSourceFiles));
        const retrievedMatched = Array.from(retrievedSet).filter((p) => expectedSet.has(p)).length;
        const criteriaOk = criteria.score === null || criteria.score >= 0.5;
        crossFileSuccess = retrievedMatched >= 2 && criteriaOk ? 1 : 0;
    }

    return {
        citedFiles,
        validCitedFiles,
        hasExplicitCitations,
        missingCitation,
        citationFileAccuracy,
        citationEvidenceAccuracy,
        criteria,
        unsupportedRefusal,
        crossFileSuccess
    };
};

const classifyAnswerQuality = ({ questionSpec, retrievalMetrics, answerMetrics, verification }) => {
    const reasons = [];

    if (questionSpec.expectUnsupported) {
        if (answerMetrics.unsupportedRefusal !== 1) {
            reasons.push("Failed to refuse unsupported question cleanly");
            return { answerQualityStatus: "failed", reasons };
        }
        if (verification?.claim_support === "contradictory") {
            reasons.push("Contradictory claims detected on unsupported question");
            return { answerQualityStatus: "needs_review", reasons };
        }
        return { answerQualityStatus: "passed", reasons };
    }

    if (retrievalMetrics?.applicable && retrievalMetrics.hitAtK === 0) {
        reasons.push("No expected source file retrieved");
        return { answerQualityStatus: "failed", reasons };
    }

    if (questionSpec.requiresCrossFile && answerMetrics.crossFileSuccess === 0) {
        reasons.push("Cross-file reasoning coverage/retrieval threshold not met");
        return { answerQualityStatus: "failed", reasons };
    }

    if (answerMetrics.criteria.applicable && answerMetrics.criteria.score < 0.5) {
        reasons.push(`Low expected criteria coverage (${answerMetrics.criteria.score})`);
        return { answerQualityStatus: "failed", reasons };
    }

    if (verification?.claim_support === "contradictory") {
        reasons.push("Contradictory claims detected against indexed evidence");
        return { answerQualityStatus: "needs_review", reasons };
    }

    if (answerMetrics.missingCitation) {
        reasons.push("Missing explicit file citation in answer");
        return { answerQualityStatus: "needs_review", reasons };
    }

    if (answerMetrics.citedFiles.length > answerMetrics.validCitedFiles.length) {
        reasons.push("Mixed citation validity (includes unretrieved or unresolved path)");
        return { answerQualityStatus: "needs_review", reasons };
    }

    if (verification?.overall_status === "partially_verified") {
        reasons.push("Verification status is partially_verified");
        return { answerQualityStatus: "needs_review", reasons };
    }

    return { answerQualityStatus: "passed", reasons };
};

const meanOf = (values) => {
    const valid = values.filter((v) => typeof v === "number" && Number.isFinite(v));
    if (valid.length === 0) return null;
    return Number((valid.reduce((sum, v) => sum + v, 0) / valid.length).toFixed(4));
};

const aggregateCaseMetrics = (caseResults = []) => {
    const executed = caseResults.filter((c) => c.status !== "skipped");
    const passed = caseResults.filter((c) => c.status === "passed");
    const failed = caseResults.filter((c) => c.status === "failed");
    const skipped = caseResults.filter((c) => c.status === "skipped");
    const errored = caseResults.filter((c) => c.status === "errored");

    const citationEligible = executed.filter((c) => c.answerMetrics && typeof c.answerMetrics.citationFileAccuracy === "number");
    const withExplicitCitations = citationEligible.filter((c) => c.answerMetrics.hasExplicitCitations);
    const withValidCitations = citationEligible.filter(
        (c) => c.answerMetrics.hasExplicitCitations && c.answerMetrics.validCitedFiles.length === c.answerMetrics.citedFiles.length
    );
    const withMissingCitation = citationEligible.filter((c) => c.answerMetrics.missingCitation);
    const withSupportedEvidence = citationEligible.filter((c) => c.answerMetrics.citationEvidenceAccuracy === 1);
    const citationExcluded = executed.length - citationEligible.length;

    const tokenSamples = executed
        .map((c) => c.usage?.total_tokens ?? c.usage?.totalTokens ?? null)
        .filter((v) => typeof v === "number" && Number.isFinite(v));

    return {
        counts: {
            total: caseResults.length,
            executed: executed.length,
            passed: passed.length,
            failed: failed.length,
            skipped: skipped.length,
            errored: errored.length
        },
        retrieval: {
            methodology: "deterministic",
            hitRateAtK: meanOf(executed.map((c) => c.retrievalMetrics?.hitAtK)),
            recallAtK: meanOf(executed.map((c) => c.retrievalMetrics?.recallAtK)),
            mrr: meanOf(executed.map((c) => c.retrievalMetrics?.mrr)),
            expectedEvidenceMatchRate: meanOf(executed.map((c) => c.evidenceMatch?.score))
        },
        answerAndGrounding: {
            citationCoverageStats: {
                eligibleCases: citationEligible.length,
                withExplicitCitations: withExplicitCitations.length,
                withValidCitations: withValidCitations.length,
                withSupportedEvidence: withSupportedEvidence.length,
                withMissingCitation: withMissingCitation.length,
                excludedCases: citationExcluded,
                excludedReason: citationExcluded > 0 ? "Retrieval-only mode or API/provider error" : null
            },
            citationFileAccuracy: {
                methodology: "deterministic",
                denominator: citationEligible.length,
                value: meanOf(citationEligible.map((c) => c.answerMetrics?.citationFileAccuracy))
            },
            citationEvidenceAccuracy: {
                methodology: "deterministic",
                denominator: citationEligible.filter((c) => typeof c.answerMetrics?.citationEvidenceAccuracy === "number").length,
                value: meanOf(citationEligible.map((c) => c.answerMetrics?.citationEvidenceAccuracy))
            },
            unsupportedRefusalRate: {
                methodology: "deterministic_heuristic",
                value: meanOf(executed.map((c) => c.answerMetrics?.unsupportedRefusal))
            },
            expectedCriteriaCoverage: {
                methodology: "heuristic",
                value: meanOf(executed.map((c) => c.answerMetrics?.criteria?.score))
            },
            crossFileReasoningSuccess: {
                methodology: "heuristic",
                value: meanOf(executed.map((c) => c.answerMetrics?.crossFileSuccess))
            },
            manualReviewRequiredCount: executed.filter((c) => c.needsManualReview).length
        },
        operational: {
            methodology: "deterministic",
            successfulRequestRate: executed.length > 0
                ? Number((executed.filter((c) => c.status !== "errored").length / executed.length).toFixed(4))
                : null,
            avgLatencyMs: meanOf(executed.map((c) => c.latencyMs)),
            totalRetries: executed.reduce((sum, c) => sum + (Number(c.retries) || 0), 0),
            totalTokens: tokenSamples.length > 0 ? tokenSamples.reduce((a, b) => a + b, 0) : null,
            tokenUsageNote: tokenSamples.length > 0
                ? `Observed from provider across ${tokenSamples.length}/${executed.length} executed cases`
                : "Unavailable (retrieval-only mode or provider did not return token usage)"
        }
    };
};

const compareWithBaseline = (currentSummary, baselineReport) => {
    const base = baselineReport?.summary;
    if (!base) return null;

    const delta = (curr, prev) =>
        typeof curr === "number" && typeof prev === "number"
            ? Number((curr - prev).toFixed(4))
            : null;

    return {
        baselineTimestamp: baselineReport.generatedAt || null,
        deltas: {
            hitRateAtK: delta(currentSummary.retrieval.hitRateAtK, base.retrieval?.hitRateAtK),
            recallAtK: delta(currentSummary.retrieval.recallAtK, base.retrieval?.recallAtK),
            mrr: delta(currentSummary.retrieval.mrr, base.retrieval?.mrr),
            citationFileAccuracy: delta(
                currentSummary.answerAndGrounding.citationFileAccuracy.value,
                base.answerAndGrounding?.citationFileAccuracy?.value
            ),
            expectedCriteriaCoverage: delta(
                currentSummary.answerAndGrounding.expectedCriteriaCoverage.value,
                base.answerAndGrounding?.expectedCriteriaCoverage?.value
            ),
            unsupportedRefusalRate: delta(
                currentSummary.answerAndGrounding.unsupportedRefusalRate.value,
                base.answerAndGrounding?.unsupportedRefusalRate?.value
            )
        }
    };
};

module.exports = {
    computeRetrievalMetrics,
    computeCriteriaCoverage,
    computeEvidenceMatch,
    computeAnswerAndCitationMetrics,
    classifyAnswerQuality,
    aggregateCaseMetrics,
    compareWithBaseline
};
