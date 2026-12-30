const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseCitations } = require("../src/modules/mentor/evidenceVerifier.service");
const { extractRateLimitDiagnostics } = require("../src/services/ai/openAICompatibleAdapter");
const {
    evaluateCaseOutput,
    isRateLimitError,
    extractTokenUsage,
    loadCheckpoint,
    compactBenchmarkContext,
    sanitizeRateLimitDiagnostics
} = require("../src/evaluation/runMentorFaithfulness");

describe("Phase 8: Live Mentor Faithfulness Evaluator (Offline Unit Tests)", () => {
    it("separates echoed missing paths in abstention cases from fabricated citations", () => {
        const knownPaths = new Set(["backend/src/utils/ApiError.js"]);
        const res = evaluateCaseOutput({
            testCase: {
                id: "MG-09",
                query: "Explain QuantumGraphEngine in backend/src/quantum/engine.js.",
                supportStatus: "abstain",
                expectsGraphIntelligence: false,
                requiredEvidenceFiles: []
            },
            retrieved: { sources: [], staticIntelligenceAttached: false },
            answer: "I couldn't verify `backend/src/quantum/engine.js` in the indexed repository.",
            knownPaths
        });

        assert.equal(res.abstained, true);
        assert.equal(res.abstentionCorrect, true);
        assert.equal(res.fabricatedCitationCount, 0);
        assert.deepEqual(res.echoedMissingPaths, ["backend/src/quantum/engine.js"]);
        assert.equal(res.claimLevelStatus, "pass_deterministic");
    });

    it("detects fabricated citations and marks supported answers manual_review_required", () => {
        const knownPaths = new Set(["backend/src/utils/ApiError.js"]);
        const res = evaluateCaseOutput({
            testCase: {
                id: "MG-01",
                query: "Where is ApiError defined?",
                supportStatus: "supported",
                expectsGraphIntelligence: false,
                requiredEvidenceFiles: ["backend/src/utils/ApiError.js"]
            },
            retrieved: {
                sources: [{ filePath: "backend/src/utils/ApiError.js" }],
                staticIntelligenceAttached: false
            },
            answer: "Defined in `backend/src/utils/ApiError.js:1-10` and also `backend/src/fake/MadeUp.js:5`.",
            knownPaths
        });

        assert.equal(res.requiredEvidenceMatched, 1);
        assert.equal(res.validCitationCount, 1);
        assert.equal(res.fabricatedCitationCount, 1);
        assert.deepEqual(res.fabricatedCitations, ["backend/src/fake/MadeUp.js"]);
        assert.equal(res.claimLevelStatus, "manual_review_required");
    });

    it("recognizes rate-limit and TPM errors for safe early stopping", () => {
        assert.equal(isRateLimitError({ status: 429, message: "Too many requests" }), true);
        assert.equal(isRateLimitError({ statusCode: 503, message: "Service unavailable" }), true);
        assert.equal(isRateLimitError({ message: "Request exceeds TPM limit" }), true);
        assert.equal(isRateLimitError({ status: 400, message: "Bad request" }), false);
    });

    it("parses Groq CJK lenticular citations 【path:line-range】 and rejects traversal", () => {
        const known = new Set([
            "backend/src/utils/ApiError.js",
            "backend/src/middleware/errorHandler.js"
        ]);
        const mg02 = "Imports **`backend/src/utils/ApiError.js`**【backend/src/middleware/errorHandler.js:1-2】【backend/src/middleware/errorHandler.js:42-65】.";
        const cits = parseCitations(mg02, known);
        assert.ok(cits.some((c) => c.path === "backend/src/utils/ApiError.js"));
        assert.ok(cits.some((c) => c.path === "backend/src/middleware/errorHandler.js" && c.startLine === 1 && c.endLine === 2));
        assert.ok(cits.some((c) => c.path === "backend/src/middleware/errorHandler.js" && c.startLine === 42 && c.endLine === 65));

        const bad = parseCitations("See 【../../etc/passwd:1-3】.", known);
        assert.equal(bad.some((c) => c.pathValid), false);
    });

    it("normalizes snake_case, camelCase, and missing token usage accurately", () => {
        assert.deepEqual(extractTokenUsage({ prompt_tokens: 4915, completion_tokens: 303, total_tokens: 5218 }), {
            promptTokens: 4915,
            completionTokens: 303,
            totalTokens: 5218
        });
        assert.deepEqual(extractTokenUsage({ promptTokens: 100, completionTokens: 25 }), {
            promptTokens: 100,
            completionTokens: 25,
            totalTokens: 125
        });
        assert.equal(extractTokenUsage(null), null);
        assert.equal(extractTokenUsage("unavailable"), null);
    });

    it("loads only completed matching cases on resume and rejects identity mismatch", () => {
        const tmpFile = path.join(os.tmpdir(), `phase8-ckpt-${Date.now()}.json`);
        const identity = {
            datasetName: "mentor-grounding-v1",
            datasetVersion: "1.0.0",
            repositoryId: "repo-1",
            indexVersion: 3,
            provider: "groq",
            configuredModel: "openai/gpt-oss-120b"
        };
        fs.writeFileSync(tmpFile, JSON.stringify({
            ...identity,
            results: [
                { id: "MG-01", status: "completed", answer: "ok" },
                { id: "MG-02", status: "blocked", error: "rate limit" },
                { id: "MG-03", status: "failed", error: "boom" }
            ]
        }));
        try {
            const loaded = loadCheckpoint(tmpFile, identity);
            assert.equal(loaded.size, 1);
            assert.equal(loaded.has("MG-01"), true);
            assert.equal(loaded.has("MG-02"), false);
            assert.equal(loaded.has("MG-03"), false);

            assert.throws(
                () => loadCheckpoint(tmpFile, { ...identity, indexVersion: 2 }),
                /mismatch/i
            );
        } finally {
            fs.unlinkSync(tmpFile);
        }
    });

    it("compactBenchmarkContext drops verbose preamble sub-blocks while preserving static intelligence, symbols, relationships, and retrieved chunks verbatim", () => {
        const raw = [
            "[STATIC_GRAPH_INTELLIGENCE snapshot=v3]",
            "Nodes=85, Edges=210, ImportCycles=0.",
            "",
            "REPOSITORY METADATA & ARCHITECTURE:",
            "X".repeat(2000),
            "",
            "ENTRY POINTS:",
            "Y".repeat(1500),
            "",
            "ARCHITECTURAL LAYERS:",
            "Z".repeat(2500),
            "",
            "RELEVANT CODE SYMBOLS:",
            "- getArchitecture (function) in backend/src/modules/architecture/architecture.controller.js:4",
            "",
            "VERIFIED FILE/SYMBOL RELATIONSHIPS:",
            "- backend/src/modules/architecture/architecture.routes.js -> backend/src/modules/architecture/architecture.controller.js (mounts_route:39)",
            "- backend/src/modules/architecture/architecture.controller.js -> backend/src/modules/architecture/architecture.service.js (calls:8)",
            "",
            "<untrusted_repository_data>",
            "RETRIEVED CODE CHUNKS:",
            "FILE: backend/src/modules/architecture/architecture.controller.js:1-20",
            "const getArchitecture = asyncHandler(...);",
            "</untrusted_repository_data>"
        ].join("\n");

        const compacted = compactBenchmarkContext(raw);
        assert.ok(compacted.length < raw.length / 4);
        assert.ok(compacted.includes("[STATIC_GRAPH_INTELLIGENCE snapshot=v3]"));
        assert.ok(compacted.includes("RELEVANT CODE SYMBOLS:"));
        assert.ok(compacted.includes("VERIFIED FILE/SYMBOL RELATIONSHIPS:"));
        // MG-04 regression: routes & service relationship evidence MUST survive
        assert.ok(compacted.includes("backend/src/modules/architecture/architecture.routes.js"));
        assert.ok(compacted.includes("backend/src/modules/architecture/architecture.service.js"));
        assert.ok(compacted.includes("FILE: backend/src/modules/architecture/architecture.controller.js:1-20"));
        assert.ok(!compacted.includes("ENTRY POINTS:"));
        assert.ok(!compacted.includes("ARCHITECTURAL LAYERS:"));
        assert.ok(!compacted.includes("REPOSITORY METADATA & ARCHITECTURE:"));
        // Determinism
        assert.equal(compactBenchmarkContext(raw), compacted);
        // Safe fallback when delimiter absent
        assert.equal(compactBenchmarkContext("plain context"), "plain context");
    });

    it("enforces compactContext checkpoint identity with backward compatibility for legacy checkpoints", () => {
        const baseIdentity = {
            datasetName: "mentor-grounding-v1",
            datasetVersion: "1.0.0",
            repositoryId: "repo-1",
            indexVersion: 3,
            provider: "groq",
            configuredModel: "openai/gpt-oss-120b"
        };

        const legacyFile = path.join(os.tmpdir(), `phase87-legacy-${Date.now()}.json`);
        const compactFile = path.join(os.tmpdir(), `phase87-compact-${Date.now()}.json`);
        const legacyPayload = JSON.stringify({
            ...baseIdentity,
            results: [{ id: "MG-01", status: "completed", answer: "ok" }]
        });
        const compactPayload = JSON.stringify({
            ...baseIdentity,
            compactContext: true,
            results: [{ id: "MG-01", status: "completed", answer: "ok-compact" }]
        });

        fs.writeFileSync(legacyFile, legacyPayload);
        fs.writeFileSync(compactFile, compactPayload);

        try {
            // Backward compatibility: missing compactContext treated as false
            const legacyLoaded = loadCheckpoint(legacyFile, { ...baseIdentity, compactContext: false });
            assert.equal(legacyLoaded.size, 1);

            // Reject mixing legacy (false) with compact (true), and verify file is untouched
            assert.throws(
                () => loadCheckpoint(legacyFile, { ...baseIdentity, compactContext: true }),
                /compactContext/i
            );
            assert.equal(fs.readFileSync(legacyFile, "utf8"), legacyPayload);

            // Compact checkpoint resumes under compactContext=true only
            const compactLoaded = loadCheckpoint(compactFile, { ...baseIdentity, compactContext: true });
            assert.equal(compactLoaded.size, 1);
            assert.throws(
                () => loadCheckpoint(compactFile, { ...baseIdentity, compactContext: false }),
                /compactContext/i
            );
            assert.equal(fs.readFileSync(compactFile, "utf8"), compactPayload);

            // Model mismatch still rejected
            assert.throws(
                () => loadCheckpoint(compactFile, { ...baseIdentity, compactContext: true, configuredModel: "openai/gpt-oss-20b" }),
                /mismatch/i
            );
        } finally {
            fs.unlinkSync(legacyFile);
            fs.unlinkSync(compactFile);
        }
    });

    it("extracts allowlisted 429 rate-limit diagnostics without leaking secrets and keeps missing/malformed headers null", () => {
        const fakeResponse = {
            status: 429,
            headers: new Headers({
                "retry-after": "12",
                "x-ratelimit-remaining-requests": "29",
                "x-ratelimit-remaining-tokens": "140",
                "x-ratelimit-reset-requests": "2s",
                "x-ratelimit-reset-tokens": "48s",
                "authorization": "Bearer gsk_SECRET_DO_NOT_LEAK",
                "x-custom-secret": "should-never-appear"
            })
        };

        const diag = extractRateLimitDiagnostics(fakeResponse);
        assert.deepEqual(diag, {
            httpStatus: 429,
            retryAfter: "12",
            remainingRequests: 29,
            remainingTokens: 140,
            resetRequests: "2s",
            resetTokens: "48s"
        });
        assert.ok(!JSON.stringify(diag).includes("gsk_SECRET"));
        assert.ok(!JSON.stringify(diag).includes("should-never-appear"));

        // Missing or malformed headers stay null — never guessed
        const malformed = extractRateLimitDiagnostics({
            status: 429,
            headers: new Headers({
                "x-ratelimit-remaining-tokens": "not-a-number",
                "retry-after": "x".repeat(200)
            })
        });
        assert.deepEqual(malformed, {
            httpStatus: 429,
            retryAfter: null,
            remainingRequests: null,
            remainingTokens: null,
            resetRequests: null,
            resetTokens: null
        });

        // sanitizeRateLimitDiagnostics preserves allowlisted fields and handles bare 429 error
        assert.deepEqual(sanitizeRateLimitDiagnostics({ statusCode: 429 }), {
            httpStatus: 429,
            retryAfter: null,
            remainingRequests: null,
            remainingTokens: null,
            resetRequests: null,
            resetTokens: null
        });
        assert.equal(sanitizeRateLimitDiagnostics({ statusCode: 400 }), null);
        assert.deepEqual(
            sanitizeRateLimitDiagnostics({ rateLimit: { ...diag, extraSecret: "leaked" } }),
            diag
        );
    });
});
