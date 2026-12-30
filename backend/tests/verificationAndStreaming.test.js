process.env.NODE_ENV = "test";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const RepositoryFile = require("../src/models/RepositoryFile");
const CodeSymbol = require("../src/models/CodeSymbol");
const Repository = require("../src/models/Repository");
const CodeChunk = require("../src/models/CodeChunk");
const {
    verifyMentorResponse,
    parseCitations,
    redactAccidentalSecrets
} = require("../src/modules/mentor/evidenceVerifier.service");
const { createBufferedStreamSanitizer } = require("../src/modules/mentor/mentor.service");
const { runWithRouting } = require("../src/services/ai/aiRouter.service");
const { isEmbeddingCompatible, computeReciprocalRankFusion, rankChunkCandidates } = require("../src/modules/mentor/hybridRetrieval.service");
const { reembedRepositoryChunks } = require("../src/modules/analysis/embedding.service");
const { ByteBudgetManager } = require("../src/modules/analysis/analysis.service");
const { chunkSourceFileWithReport } = require("../src/intelligence/chunking/astChunker");
const { InProcessJobQueue } = require("../src/jobs/jobQueue");

const stubDbForVerification = (files, symbols) => {
    const origFileFind = RepositoryFile.find;
    const origSymbolFind = CodeSymbol.find;

    RepositoryFile.find = () => ({
        select: () => ({
            lean: async () => files
        })
    });
    CodeSymbol.find = () => ({
        select: () => ({
            limit: () => ({
                lean: async () => symbols
            })
        })
    });

    return () => {
        RepositoryFile.find = origFileFind;
        CodeSymbol.find = origSymbolFind;
    };
};

describe("Priority Zero: Citation Parser & Evidence Verification", () => {
    const mockFiles = [
        { path: "backend/src/app.js", lineCount: 100, parseStatus: "parsed" },
        { path: "server.js", lineCount: 40, parseStatus: "parsed" },
        { path: "docs/my guide.md", lineCount: 30, parseStatus: "parsed" },
        { path: "src/a.js", lineCount: 50, parseStatus: "parsed" },
        { path: "src/b.js", lineCount: 50, parseStatus: "parsed" }
    ];
    const mockSymbols = [
        { name: "createApp", filePath: "backend/src/app.js", startLine: 10, endLine: 45 },
        { name: "handleAuth", filePath: "src/a.js", startLine: 5, endLine: 20 },
        { name: "handleAuth", filePath: "src/b.js", startLine: 8, endLine: 25 }
    ];
    const mockRepo = { _id: "64f1a2b3c4d5e6f7a8b9c0d1", indexedCommitSha: "deadbeef", activeIndexVersion: 2 };

    it("parses backticked, unbackticked, root-level, :L10-L25, and space-containing citations while rejecting traversal", () => {
        const known = new Set(mockFiles.map((f) => f.path));
        const text = "See backend/src/app.js:L10-L25, `docs/my guide.md:5-12`, server.js:10, `../../etc/passwd:1`, and `backend/src/app.js`.";
        const citations = parseCitations(text, known);

        assert.ok(citations.some((c) => c.path === "backend/src/app.js" && c.startLine === 10 && c.endLine === 25 && c.pathValid));
        assert.ok(citations.some((c) => c.path === "docs/my guide.md" && c.startLine === 5 && c.endLine === 12 && c.pathValid));
        assert.ok(citations.some((c) => c.path === "server.js" && c.startLine === 10 && c.pathValid));
        assert.ok(citations.some((c) => c.pathValid === false && c.pathError === "path_traversal"));
    });

    it("detects invalid start lines, invalid end lines, reversed ranges, and unrecognized/duplicate symbols", async () => {
        const restore = stubDbForVerification(mockFiles, mockSymbols);
        try {
            const res = await verifyMentorResponse({
                repository: mockRepo,
                answer: "Function `createApp` is in `backend/src/app.js:25-10`. Also `backend/src/app.js:95-150`, `server.js:0`, `fakeSymbolCall()` and duplicate `handleAuth`.",
                retrievedSources: [
                    { path: "backend/src/app.js", startLine: 10, endLine: 45, symbolName: "nonExistentSymbol", evidenceType: "chunk" }
                ],
                retrievedChunks: [
                    { filePath: "backend/src/app.js", symbolName: "createApp", content: "function createApp() { return app; }" }
                ]
            });

            // Never preserve an invalid symbolName on retrievedSources!
            assert.equal(res.sources[0].symbolName, null);
            assert.equal(res.sources[0].symbolMatchStatus, "invalid_or_missing");

            assert.equal(res.verification.line_range_validity, "invalid");
            assert.equal(res.verification.invalidLineRangeCount, 3);
            assert.equal(res.verification.symbol_validity, "invalid");
            assert.ok(res.verification.unrecognizedSymbols.includes("fakeSymbolCall"));
            assert.ok(res.verification.ambiguousSymbols.some((s) => s.name === "handleAuth"));
            assert.equal(res.verification.overall_status, "invalid_references");
            assert.equal(res.verification.confidence, "low");
        } finally {
            restore();
        }
    });

    it("separates citation existence from claim support and catches unsupported/contradictory claims", async () => {
        const restore = stubDbForVerification(mockFiles, mockSymbols);
        try {
            // Answer with no citations at all
            const noCite = await verifyMentorResponse({
                repository: mockRepo,
                answer: "This endpoint validates requests and saves them to MongoDB.",
                retrievedSources: [{ path: "backend/src/app.js", startLine: 10, endLine: 45, symbolName: "createApp" }],
                retrievedChunks: [{ filePath: "backend/src/app.js", content: "function createApp() { return express(); }" }]
            });
            assert.equal(noCite.verification.citation_validity, "none");
            assert.notEqual(noCite.verification.overall_status, "verified");

            // Answer citing valid path but making contradictory claim about invented path
            const contra = await verifyMentorResponse({
                repository: mockRepo,
                answer: "The function `createApp` in `backend/src/app.js:10-45` calls `invented/module.js` for Redis caching.",
                retrievedSources: [{ path: "backend/src/app.js", startLine: 10, endLine: 45, symbolName: "createApp" }],
                retrievedChunks: [{ filePath: "backend/src/app.js", symbolName: "createApp", content: "function createApp() { return express(); }" }]
            });
            assert.equal(contra.verification.claim_support, "contradictory");
            assert.equal(contra.verification.overall_status, "partially_verified");
            assert.ok(contra.verification.citedVerifiedPaths.includes("backend/src/app.js"));
            assert.equal(contra.verification.rejectedReferenceCount, 1);

            // Insufficient evidence
            const empty = await verifyMentorResponse({
                repository: mockRepo,
                answer: "Maybe it uses Kafka.",
                retrievedSources: [],
                retrievedChunks: []
            });
            assert.equal(empty.verification.overall_status, "insufficient_evidence");
            assert.equal(empty.verification.source_exists, false);

            // Fully supported + cited answer
            const good = await verifyMentorResponse({
                repository: mockRepo,
                answer: "The `createApp` function in `backend/src/app.js:10-45` initializes Express.",
                retrievedSources: [{ path: "backend/src/app.js", startLine: 10, endLine: 45, symbolName: "createApp" }],
                retrievedChunks: [{ filePath: "backend/src/app.js", symbolName: "createApp", content: "function createApp() { return express(); }" }]
            });
            assert.equal(good.verification.overall_status, "verified");
            assert.equal(good.verification.confidence, "high");
            assert.equal(good.sources[0].verificationStatus, "validated_and_cited");
        } finally {
            restore();
        }
    });

    it("redacts secret-like strings across buffered stream boundaries BEFORE emitting tokens", () => {
        const emitted = [];
        const sanitizer = createBufferedStreamSanitizer((chunk) => emitted.push(chunk), 48);

        const secretChunks = [
            "Here is config: ",
            "gsk_superSecret",
            "TokenValue12345",
            " and normal text continuing for quite a while to flush buffer safely."
        ];
        for (const c of secretChunks) {
            sanitizer.push(c);
        }
        sanitizer.flush();

        const combined = emitted.join("");
        assert.equal(combined.includes("gsk_superSecretTokenValue12345"), false);
        assert.ok(combined.includes("[REDACTED_KEY]"));
        assert.ok(redactAccidentalSecrets("API_KEY=\"abcdef1234567890\"").includes("[REDACTED_SECRET]"));
    });
});

describe("Priority Zero: Streaming Fallback Reset, Cancellation, and Embeddings", () => {
    it("emits onReset when a provider fails after partial tokens so fallback never concatenates", async () => {
        const events = [];
        const failingPrimary = {
            name: "primary",
            async streamChatCompletion(_msgs, { onToken }) {
                onToken("Partial draft ");
                throw new Error("Upstream stream dropped");
            }
        };
        const workingFallback = {
            name: "fallback",
            async streamChatCompletion(_msgs, { onToken }) {
                onToken("Clean fallback answer");
                return { content: "Clean fallback answer", provider: "fallback", model: "fast-model", usage: null, latencyMs: 12 };
            }
        };

        const result = await runWithRouting({
            taskType: "beginner",
            messages: [{ role: "user", content: "hi" }],
            stream: true,
            routesOverride: [
                { provider: "primary", adapter: failingPrimary, model: "m1", isFallback: false },
                { provider: "fallback", adapter: workingFallback, model: "fast-model", isFallback: true }
            ],
            onToken: (d) => events.push({ type: "token", d }),
            onReset: (r) => events.push({ type: "reset", r }),
            onStatus: (s) => events.push({ type: "status", s })
        });

        assert.equal(result.content, "Clean fallback answer");
        assert.equal(result.fallbackUsed, true);
        assert.deepEqual(
            events.map((e) => e.type),
            ["token", "reset", "status", "token"]
        );
    });

    it("rejects incompatible embedding dimensions/providers and handles re-embedding safely", async () => {
        const compat = isEmbeddingCompatible(
            { embedding: [0.1, 0.2], embeddingProvider: "openai", embeddingModel: "text-embedding-3-small" },
            { vector: [0.1, 0.2, 0.3], provider: "local-hash", model: "deterministic-ngram-128d" }
        );
        assert.equal(compat.compatible, false);
        assert.equal(compat.reason, "dimension_mismatch");

        // Test rankChunkCandidates records incompatible vectors without crashing
        const ranked = rankChunkCandidates({
            candidates: [
                {
                    chunk: {
                        _id: "c1",
                        filePath: "src/app.js",
                        content: "express router",
                        embedding: [1, 2, 3], // wrong dimension vs 128d
                        embeddingProvider: "openai",
                        embeddingModel: "old-model"
                    },
                    reasons: new Set(["Path match"])
                }
            ],
            entities: { tokens: ["express"], exactSymbols: [], lineNumbers: [] },
            fileScoreMap: new Map([["src/app.js", 10]]),
            seedPathsSet: new Set(["src/app.js"]),
            neighborPathsSet: new Set(["src/app.js"]),
            queryEmbedMeta: { vector: new Array(128).fill(0.05), provider: "local-hash", model: "deterministic-ngram-128d" }
        });
        assert.equal(ranked.vectorStats.incompatibleVectors, 1);
        assert.equal(ranked.ranked.length, 1);

        // RRF combines multiple ranked lists properly
        const rrf = computeReciprocalRankFusion([
            { ids: ["a", "b"], weight: 1 },
            { ids: ["b", "c"], weight: 1 }
        ]);
        assert.ok(rrf.get("b") > rrf.get("a"));
    });

    it("reembedRepositoryChunks updates stale chunks to active contract", async () => {
        const origRepoFind = Repository.findById;
        const origChunkFind = CodeChunk.find;
        const origBulkWrite = CodeChunk.bulkWrite;

        let savedMeta = null;
        let bulkOpsCount = 0;

        Repository.findById = async () => ({
            _id: "64f1a2b3c4d5e6f7a8b9c0d1",
            activeIndexVersion: 1,
            embeddingMetadata: null,
            async save() {
                savedMeta = this.embeddingMetadata;
            }
        });
        CodeChunk.find = () => ({
            select: () => ({
                lean: async () => [
                    {
                        _id: "chk1",
                        filePath: "src/index.js",
                        content: "console.log(1);",
                        embedding: [0.1, 0.2], // stale dimension
                        embeddingProvider: "old",
                        embeddingModel: "old",
                        embeddingVersion: "v0"
                    }
                ]
            })
        });
        CodeChunk.bulkWrite = async (ops) => {
            bulkOpsCount = ops.length;
            return { modifiedCount: ops.length };
        };

        try {
            const report = await reembedRepositoryChunks("64f1a2b3c4d5e6f7a8b9c0d1");
            assert.equal(report.reembeddedCount, 1);
            assert.equal(bulkOpsCount, 1);
            assert.equal(savedMeta.provider, "local-hash");
            assert.equal(savedMeta.dimension, 128);
        } finally {
            Repository.findById = origRepoFind;
            CodeChunk.find = origChunkFind;
            CodeChunk.bulkWrite = origBulkWrite;
        }
    });
});

describe("Indexing Reliability: Atomic Byte Budget, Chunk Continuation & Queue Cancellation", () => {
    it("prevents concurrent workers from exceeding MAX_INDEXED_CONTENT_BYTES", async () => {
        const budget = new ByteBudgetManager(1000);
        const files = [400, 400, 400, 400];
        const granted = await Promise.all(
            files.map(async (size) => budget.tryReserve(size))
        );
        const grantedCount = granted.filter(Boolean).length;
        assert.equal(grantedCount, 2);
        assert.ok(budget.reservedBytes <= 1000);
    });

    it("reports partial chunk coverage and emits continuation chunk instead of silently slicing", () => {
        const bigLines = Array.from({ length: 120 }, (_, i) => `const item${i} = "value_${i}_padding_text_to_create_chunks";`);
        const report = chunkSourceFileWithReport({
            filePath: "src/huge.js",
            language: "JavaScript",
            content: bigLines.join("\n"),
            targetChars: 400,
            maxChunks: 3
        });

        assert.equal(report.chunks.length, 3);
        assert.equal(report.partialCoverage, true);
        assert.ok(report.chunksOmitted > 0);
        assert.equal(report.chunks[2].isContinuation, true);
        assert.ok(report.chunks[2].content.includes("PARTIAL FILE COVERAGE NOTICE"));
    });

    it("propagates AbortSignal when a queued/active job is cancelled or times out", async () => {
        const queue = new InProcessJobQueue({ concurrency: 1, jobTimeoutMs: 5000 });
        let observedAbort = false;
        let markStarted;
        const started = new Promise((resolve) => {
            markStarted = resolve;
        });

        queue.registerProcessor((_payload, { signal }) => new Promise((resolve) => {
            markStarted();
            signal.addEventListener("abort", () => {
                observedAbort = true;
                resolve();
            }, { once: true });
        }));

        queue.enqueue({ repositoryId: "repo1", jobId: "job1" });
        await started;
        const cancelRes = queue.cancel("repo1", "Test cancel");
        await new Promise((r) => setTimeout(r, 25));

        assert.equal(cancelRes.cancelled, true);
        assert.equal(observedAbort, true);
    });
});
