const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resolveIsolatedDisposableUri } = require("./helpers/disposableMongo");
const mongoose = require("mongoose");

process.env.BODHI_DISABLE_DOTENV = "1";
delete process.env.MONGODB_URI;

const env = require("../src/config/env");
const { ensureSnapshotIndexes } = require("../src/config/db");
const { GeminiEmbeddingAdapter } = require("../src/services/ai/geminiEmbeddingAdapter");
const {
    geminiAdapter,
    getActiveEmbeddingContract,
    embedTexts
} = require("../src/services/ai/aiRouter.service");
const { isEmbeddingCompatible, retrieveHybridContext } = require("../src/modules/mentor/hybridRetrieval.service");
const { reembedRepositoryChunks } = require("../src/modules/analysis/embedding.service");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeChunk = require("../src/models/CodeChunk");
const CodeSymbol = require("../src/models/CodeSymbol");
const CodeRelationship = require("../src/models/CodeRelationship");

const makeUnitVec = (dims, hotIndex = 0) => {
    const vec = new Array(dims).fill(0);
    vec[hotIndex] = 1;
    return vec;
};

const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const FORBIDDEN_DB_NAMES = new Set(["admin", "local", "config", "bodhi", "prod", "production"]);

const validateDisposableTestUri = (rawUri) => {
    const parsed = new URL(rawUri.trim());
    if (parsed.protocol !== "mongodb:") throw new Error("Only mongodb:// allowed");
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!ALLOWED_LOCAL_HOSTS.has(host)) throw new Error("Non-local host rejected");
    const dbName = parsed.pathname.replace(/^\/+/, "").split("/")[0];
    if (!dbName || FORBIDDEN_DB_NAMES.has(dbName.toLowerCase()) || !/(test|disposable)/i.test(dbName)) {
        throw new Error(`Non-disposable database "${dbName}" rejected`);
    }
    return { uri: rawUri.trim(), dbName };
};

// ---------------------------------------------------------------------------
// 1. Gemini Embedding Adapter & Contract Unit Tests (Offline)
// ---------------------------------------------------------------------------
describe("Day 5 Gemini Embedding Adapter & Contract (Offline)", () => {
    it("handles single embedContent and batchEmbedContents with taskType differentiation and ordering", async () => {
        const origFetch = global.fetch;
        const calls = [];
        const adapter = new GeminiEmbeddingAdapter({
            apiKey: "test-gemini-placeholder",
            baseURL: "https://generativelanguage.googleapis.com/v1beta",
            defaultModel: "gemini-embedding-001",
            defaultDimensions: 3072,
            timeoutMs: 2000,
            maxRetries: 1
        });

        global.fetch = async (url, opts) => {
            const body = JSON.parse(opts.body);
            calls.push({ url, headers: opts.headers, body });
            if (url.includes(":embedContent")) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ embedding: { values: makeUnitVec(3072, 0) } })
                };
            }
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    embeddings: [
                        { values: makeUnitVec(3072, 1) },
                        { values: makeUnitVec(3072, 2) }
                    ]
                })
            };
        };

        try {
            const queryRes = await adapter.embedTexts(["How does auth work?"], { taskType: "RETRIEVAL_QUERY" });
            assert.equal(queryRes.dimension, 3072);
            assert.equal(queryRes.embeddings.length, 1);
            assert.equal(calls[0].headers["x-goog-api-key"], "test-gemini-placeholder");
            assert.equal(calls[0].url.includes("key="), false);
            assert.equal(calls[0].body.taskType, "RETRIEVAL_QUERY");

            const docRes = await adapter.embedTexts(["chunk A", "chunk B"], { taskType: "RETRIEVAL_DOCUMENT" });
            assert.equal(docRes.dimension, 3072);
            assert.equal(docRes.embeddings.length, 2);
            assert.equal(docRes.embeddings[0][1], 1);
            assert.equal(docRes.embeddings[1][2], 1);
            assert.equal(calls[1].body.requests[0].taskType, "RETRIEVAL_DOCUMENT");
            assert.equal(calls[1].body.requests[1].taskType, "RETRIEVAL_DOCUMENT");
        } finally {
            global.fetch = origFetch;
        }
    });

    it("rejects missing key, wrong dimensions, invalid NaN/Infinity vectors, and malformed responses", async () => {
        const unconfigured = new GeminiEmbeddingAdapter({ apiKey: "" });
        await assert.rejects(
            () => unconfigured.embedTexts(["hello"]),
            (err) => err.statusCode === 503 && err.code === "EMBEDDING_NOT_CONFIGURED"
        );

        const origFetch = global.fetch;
        const adapter = new GeminiEmbeddingAdapter({
            apiKey: "test-gemini-placeholder",
            defaultDimensions: 3072,
            maxRetries: 0
        });

        try {
            // Wrong dimension (128 instead of 3072)
            global.fetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({ embedding: { values: makeUnitVec(128, 0) } })
            });
            await assert.rejects(
                () => adapter.embedTexts(["hello"]),
                (err) => err.statusCode === 502 && err.code === "AI_EMPTY_RESPONSE"
            );

            // NaN / Infinity
            const badVec = makeUnitVec(3072, 0);
            badVec[5] = Number.NaN;
            global.fetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({ embedding: { values: badVec } })
            });
            await assert.rejects(
                () => adapter.embedTexts(["hello"]),
                (err) => err.code === "AI_EMPTY_RESPONSE"
            );

            // Malformed batch count
            global.fetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({ embeddings: [{ values: makeUnitVec(3072, 0) }] })
            });
            await assert.rejects(
                () => adapter.embedTexts(["a", "b"]),
                (err) => err.code === "AI_EMPTY_RESPONSE"
            );
        } finally {
            global.fetch = origFetch;
        }
    });

    it("handles auth failure (401 without retry), rate limit (429 with bounded retry), and timeout", async () => {
        const origFetch = global.fetch;
        let attempts = 0;

        try {
            // 401 -> immediate AI_AUTH_ERROR (no retries)
            const authAdapter = new GeminiEmbeddingAdapter({
                apiKey: "bad-key",
                defaultDimensions: 3072,
                maxRetries: 2
            });
            global.fetch = async () => {
                attempts += 1;
                return { ok: false, status: 401, json: async () => ({ error: { message: "API key invalid" } }) };
            };
            await assert.rejects(
                () => authAdapter.embedTexts(["hello"]),
                (err) => err.statusCode === 502 && err.code === "AI_AUTH_ERROR"
            );
            assert.equal(attempts, 1);

            // 429 -> retries up to maxRetries then throws AI_RATE_LIMIT
            attempts = 0;
            global.fetch = async () => {
                attempts += 1;
                return {
                    ok: false,
                    status: 429,
                    headers: new Headers({ "retry-after": "0" }),
                    json: async () => ({ error: { message: "Quota exceeded" } })
                };
            };
            await assert.rejects(
                () => authAdapter.embedTexts(["hello"]),
                (err) => err.statusCode === 503 && err.code === "AI_RATE_LIMIT"
            );
            assert.equal(attempts, 3);

            // Timeout -> 504 AI_TIMEOUT
            const timeoutAdapter = new GeminiEmbeddingAdapter({
                apiKey: "test-key",
                defaultDimensions: 3072,
                timeoutMs: 25,
                maxRetries: 0
            });
            global.fetch = (_url, opts) =>
                new Promise((_resolve, reject) => {
                    opts.signal.addEventListener("abort", () => {
                        const err = new Error("Aborted");
                        err.name = "AbortError";
                        reject(err);
                    });
                });
            await assert.rejects(
                () => timeoutAdapter.embedTexts(["hello"]),
                (err) => err.statusCode === 504 && err.code === "AI_TIMEOUT"
            );
        } finally {
            global.fetch = origFetch;
        }
    });

    it("enforces 3072d vs 128d incompatibility, taskType incompatibility, and atomic re-embedding rollback", async () => {
        const query3072 = {
            provider: "gemini",
            model: "gemini-embedding-001",
            version: "v1",
            vector: makeUnitVec(3072, 0)
        };
        const chunk128 = {
            embedding: makeUnitVec(128, 0),
            embeddingProvider: "local-hash",
            embeddingModel: "deterministic-ngram-128d",
            embeddingDimension: 128,
            embeddingVersion: "v1",
            embeddingTaskType: "RETRIEVAL_DOCUMENT"
        };
        assert.equal(isEmbeddingCompatible(chunk128, query3072).compatible, false);
        assert.equal(isEmbeddingCompatible(chunk128, query3072).reason, "dimension_mismatch");

        const misIndexedQueryChunk = {
            embedding: makeUnitVec(3072, 0),
            embeddingProvider: "gemini",
            embeddingModel: "gemini-embedding-001",
            embeddingDimension: 3072,
            embeddingVersion: "v1",
            embeddingTaskType: "RETRIEVAL_QUERY"
        };
        assert.equal(isEmbeddingCompatible(misIndexedQueryChunk, query3072).reason, "task_type_mismatch");

        // Verify router fallback records fallbackReason when Gemini fails non-strictly
        const origFetch = global.fetch;
        const origKey = geminiAdapter.apiKey;
        const origRetries = geminiAdapter.maxRetries;
        geminiAdapter.apiKey = "test-placeholder";
        geminiAdapter.maxRetries = 0;
        global.fetch = async () => ({
            ok: false,
            status: 503,
            json: async () => ({ error: { message: "Service unavailable" } })
        });

        try {
            const fallbackRes = await embedTexts(["hello"], { provider: "gemini", taskType: "RETRIEVAL_QUERY" });
            assert.equal(fallbackRes.provider, "local-hash");
            assert.equal(fallbackRes.fallbackUsed, true);
            assert.ok(fallbackRes.fallbackReason);
        } finally {
            global.fetch = origFetch;
            geminiAdapter.apiKey = origKey;
            geminiAdapter.maxRetries = origRetries;
        }

        // Verify reembedRepositoryChunks does NOT touch MongoDB if a later batch fails
        const origRepoFind = Repository.findById;
        const origChunkFind = CodeChunk.find;
        const origBulkWrite = CodeChunk.bulkWrite;
        const origProvider = env.EMBEDDING_PROVIDER;
        let bulkWriteCalled = false;

        env.EMBEDDING_PROVIDER = "gemini";
        geminiAdapter.apiKey = "test-placeholder";
        geminiAdapter.maxRetries = 0;
        let batchCalls = 0;
        global.fetch = async () => {
            batchCalls += 1;
            if (batchCalls === 1) {
                return { ok: true, status: 200, json: async () => ({ embedding: { values: makeUnitVec(3072, 0) } }) };
            }
            return { ok: false, status: 429, json: async () => ({ error: { message: "Rate limit" } }) };
        };

        Repository.findById = async () => ({
            _id: "repo1",
            activeIndexVersion: 1,
            embeddingMetadata: { provider: "local-hash", dimension: 128 },
            save: async () => {}
        });
        CodeChunk.find = () => ({
            select: () => ({
                lean: async () => [
                    { _id: "c1", filePath: "a.js", content: "const a=1;", embedding: makeUnitVec(128, 0), embeddingProvider: "local-hash", embeddingModel: "deterministic-ngram-128d", embeddingVersion: "v1" },
                    { _id: "c2", filePath: "b.js", content: "const b=2;", embedding: makeUnitVec(128, 1), embeddingProvider: "local-hash", embeddingModel: "deterministic-ngram-128d", embeddingVersion: "v1" }
                ]
            })
        });
        CodeChunk.bulkWrite = async () => {
            bulkWriteCalled = true;
        };

        try {
            const contract = getActiveEmbeddingContract();
            assert.equal(contract.provider, "gemini");
            assert.equal(contract.dimension, 3072);

            const res = await reembedRepositoryChunks("repo1", { batchSize: 1 });
            assert.equal(bulkWriteCalled, false);
            assert.equal(res.reembeddedCount, 0);
            assert.equal(res.failedCount, 2);
        } finally {
            Repository.findById = origRepoFind;
            CodeChunk.find = origChunkFind;
            CodeChunk.bulkWrite = origBulkWrite;
            env.EMBEDDING_PROVIDER = origProvider;
            geminiAdapter.apiKey = origKey;
            geminiAdapter.maxRetries = origRetries;
            global.fetch = origFetch;
        }
    });
});

// ---------------------------------------------------------------------------
// 2. Real MongoDB + Controlled 3072d Gemini Dense Retrieval Validation
// ---------------------------------------------------------------------------
const rawTestUri = process.env.BODHI_TEST_MONGODB_URI;
const hasMongoUri = Boolean(rawTestUri && rawTestUri.trim());

describe("Day 5 Real MongoDB 3072d Gemini Dense Retrieval", { skip: !hasMongoUri }, () => {
    let validated;

    before(async () => {
        validated = resolveIsolatedDisposableUri(rawTestUri, "day5_gem");
        await mongoose.connect(validated.uri, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 20000 });
        assert.equal(mongoose.connection.db.databaseName, validated.dbName);
        await mongoose.connection.db.dropDatabase();
        await ensureSnapshotIndexes();
    });

    after(async () => {
        if (mongoose.connection.readyState === 1 && validated) {
            assert.equal(mongoose.connection.db.databaseName, validated.dbName);
            await mongoose.connection.db.dropDatabase();
            await mongoose.disconnect();
        }
    });

    beforeEach(async () => {
        const cols = await mongoose.connection.db.listCollections().toArray();
        for (const c of cols) await mongoose.connection.db.collection(c.name).deleteMany({});
    });

    it("scans and selects compatible 3072d Gemini chunks in MongoDB while excluding 128d chunks", async () => {
        const repo = await Repository.create({
            owner: "bodhi",
            name: "gemini-dense-test",
            fullName: "bodhi/gemini-dense-test",
            githubRepoId: 99001,
            repoUrl: "https://github.com/bodhi/gemini-dense-test",
            activeIndexVersion: 1,
            indexingStatus: "completed",
            embeddingMetadata: {
                provider: "gemini",
                model: "gemini-embedding-001",
                dimension: 3072,
                version: "v1",
                latencyMs: 42
            }
        });

        const file = await RepositoryFile.create({
            repositoryId: repo._id,
            indexVersion: 1,
            path: "src/sessionAuth.js",
            name: "sessionAuth.js",
            extension: ".js",
            language: "JavaScript",
            category: "source",
            parseStatus: "parsed"
        });

        await CodeChunk.create({
            repositoryId: repo._id,
            indexVersion: 1,
            fileId: file._id,
            filePath: "src/sessionAuth.js",
            chunkIndex: 0,
            chunkHash: "gem-1",
            startLine: 1,
            endLine: 10,
            content: "function validateBearerCredential() { return true; }",
            embedding: makeUnitVec(3072, 7),
            embeddingProvider: "gemini",
            embeddingModel: "gemini-embedding-001",
            embeddingDimension: 3072,
            embeddingVersion: "v1",
            embeddingTaskType: "RETRIEVAL_DOCUMENT"
        });

        // Stale 128d chunk in same snapshot must be excluded from 3072d vector scan
        await CodeChunk.create({
            repositoryId: repo._id,
            indexVersion: 1,
            fileId: file._id,
            filePath: "src/sessionAuth.js",
            chunkIndex: 1,
            chunkHash: "hash-legacy-1",
            startLine: 11,
            endLine: 15,
            content: "function unrelatedHelper() {}",
            embedding: makeUnitVec(128, 0),
            embeddingProvider: "local-hash",
            embeddingModel: "deterministic-ngram-128d",
            embeddingDimension: 128,
            embeddingVersion: "v1",
            embeddingTaskType: "RETRIEVAL_DOCUMENT"
        });

        const origFetch = global.fetch;
        const origKey = geminiAdapter.apiKey;
        const origProvider = env.EMBEDDING_PROVIDER;
        geminiAdapter.apiKey = "test-placeholder";
        env.EMBEDDING_PROVIDER = "gemini";
        global.fetch = async () => ({
            ok: true,
            status: 200,
            json: async () => ({ embedding: { values: makeUnitVec(3072, 7) } })
        });

        try {
            const res = await retrieveHybridContext(repo.toObject(), "How are bearer credentials verified?");
            assert.equal(res.retrieval.embeddingProvider, "gemini");
            assert.equal(res.retrieval.embeddingModel, "gemini-embedding-001");
            assert.equal(res.retrieval.embeddingDimension, 3072);
            assert.equal(res.retrieval.semanticStatus, "active");
            assert.equal(res.retrieval.vectorScanCount, 1);
            assert.equal(res.retrieval.compatibleVectors, 1);
            assert.equal(res.retrieval.incompatibleVectors, 1);
            assert.ok(res.retrieval.selectedDenseCandidates >= 1);
            assert.equal(res.selectedChunks[0].chunkHash, "gem-1");
        } finally {
            global.fetch = origFetch;
            geminiAdapter.apiKey = origKey;
            env.EMBEDDING_PROVIDER = origProvider;
        }
    });
});

// ---------------------------------------------------------------------------
// 3. Opt-In Live Gemini Embedding API + Real MongoDB Validation
// ---------------------------------------------------------------------------
const liveGeminiKey = process.env.BODHI_TEST_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
const liveGeminiEnabled = process.env.BODHI_TEST_GEMINI_LIVE === "1" && Boolean(liveGeminiKey && liveGeminiKey.trim()) && hasMongoUri;

describe("Day 5 Live Gemini Embedding API + Real MongoDB Validation", { skip: !liveGeminiEnabled }, () => {
    let validated;

    before(async () => {
        validated = resolveIsolatedDisposableUri(rawTestUri, "day5_gem");
        await mongoose.connect(validated.uri, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 20000 });
        assert.equal(mongoose.connection.db.databaseName, validated.dbName);
        await mongoose.connection.db.dropDatabase();
        await ensureSnapshotIndexes();
    });

    after(async () => {
        if (mongoose.connection.readyState === 1 && validated) {
            assert.equal(mongoose.connection.db.databaseName, validated.dbName);
            await mongoose.connection.db.dropDatabase();
            await mongoose.disconnect();
        }
    });

    it("embeds chunks with RETRIEVAL_DOCUMENT, queries with RETRIEVAL_QUERY, and retrieves from MongoDB", async () => {
        const origKey = geminiAdapter.apiKey;
        const origProvider = env.EMBEDDING_PROVIDER;
        geminiAdapter.apiKey = liveGeminiKey.trim();
        env.EMBEDDING_PROVIDER = "gemini";

        try {
            const repo = await Repository.create({
                owner: "bodhi",
                name: "live-gemini-test",
                fullName: "bodhi/live-gemini-test",
                githubRepoId: 99002,
                repoUrl: "https://github.com/bodhi/live-gemini-test",
                activeIndexVersion: 1,
                indexingStatus: "completed"
            });

            const file = await RepositoryFile.create({
                repositoryId: repo._id,
                indexVersion: 1,
                path: "src/auth/tokenGuard.js",
                name: "tokenGuard.js",
                extension: ".js",
                language: "JavaScript",
                category: "source",
                parseStatus: "parsed"
            });

            const docText = "function verifyJwtSession(req) { return jwt.verify(req.headers.authorization, secret); }";
            await CodeChunk.create({
                repositoryId: repo._id,
                indexVersion: 1,
                fileId: file._id,
                filePath: "src/auth/tokenGuard.js",
                chunkIndex: 0,
                chunkHash: "live-gem-0",
                startLine: 1,
                endLine: 5,
                content: docText,
                embedding: makeUnitVec(128, 0),
                embeddingProvider: "local-hash",
                embeddingModel: "deterministic-ngram-128d",
                embeddingDimension: 128,
                embeddingVersion: "v1"
            });

            const reembedRes = await reembedRepositoryChunks(repo._id.toString());
            assert.equal(reembedRes.reembeddedCount, 1);
            assert.equal(reembedRes.contract.dimension, 3072);

            const updatedRepo = await Repository.findById(repo._id).lean();
            const retrievalRes = await retrieveHybridContext(
                updatedRepo,
                "How are HTTP bearer sessions authenticated?"
            );

            assert.equal(retrievalRes.retrieval.semanticStatus, "active");
            assert.equal(retrievalRes.retrieval.embeddingProvider, "gemini");
            assert.equal(retrievalRes.retrieval.embeddingDimension, 3072);
            assert.equal(retrievalRes.retrieval.vectorScanCount, 1);
            assert.equal(retrievalRes.retrieval.compatibleVectors, 1);
            assert.ok(retrievalRes.retrieval.selectedDenseCandidates >= 1);

            console.log(`# [DAY5_LIVE_GEMINI_METRICS] ${JSON.stringify(retrievalRes.retrieval)}`);
        } finally {
            geminiAdapter.apiKey = origKey;
            env.EMBEDDING_PROVIDER = origProvider;
        }
    });
});
