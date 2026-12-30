const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { resolveIsolatedDisposableUri } = require("./helpers/disposableMongo");
const mongoose = require("mongoose");

process.env.BODHI_DISABLE_DOTENV = "1";
delete process.env.MONGODB_URI;

const env = require("../src/config/env");
const app = require("../src/app");
const { ensureSnapshotIndexes } = require("../src/config/db");
const { sanitizeMessage } = require("../src/utils/logger");
const { GeminiEmbeddingAdapter } = require("../src/services/ai/geminiEmbeddingAdapter");
const { geminiAdapter } = require("../src/services/ai/aiRouter.service");
const { isEmbeddingCompatible, retrieveHybridContext } = require("../src/modules/mentor/hybridRetrieval.service");
const { reembedRepositoryChunks } = require("../src/modules/analysis/embedding.service");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeChunk = require("../src/models/CodeChunk");

const makeUnitVec = (dims, hotIndex = 0) => {
    const vec = new Array(dims).fill(0);
    vec[hotIndex] = 1;
    return vec;
};

const requestJson = (server, method, urlPath) =>
    new Promise((resolve, reject) => {
        const addr = server.address();
        const req = http.request(
            {
                hostname: "127.0.0.1",
                port: addr.port,
                path: urlPath,
                method
            },
            (res) => {
                let raw = "";
                res.on("data", (chunk) => { raw += chunk; });
                res.on("end", () => {
                    try {
                        resolve({ status: res.statusCode, body: JSON.parse(raw) });
                    } catch (err) {
                        reject(err);
                    }
                });
            }
        );
        req.on("error", reject);
        req.end();
    });

// ---------------------------------------------------------------------------
// 1. Real Gemini Integration Verification (Opt-In when GEMINI_API_KEY is set)
// ---------------------------------------------------------------------------
const liveGeminiKey = (process.env.BODHI_TEST_GEMINI_API_KEY || process.env.GEMINI_API_KEY || "").trim();
const hasLiveGeminiKey = Boolean(liveGeminiKey);

describe("Day 9 Live Gemini Embedding Verification", { skip: !hasLiveGeminiKey }, () => {
    it("generates 3072d finite vectors for representative code chunks and queries, and handles errors/timeouts without logging keys", async () => {
        const adapter = new GeminiEmbeddingAdapter({
            apiKey: liveGeminiKey,
            defaultModel: "gemini-embedding-001",
            defaultDimensions: 3072,
            timeoutMs: 15000,
            maxRetries: 1
        });

        const chunks = [
            "export function verifyJwtToken(token, secret) { return jwt.verify(token, secret); }",
            "async function connectPool(uri) { return mongoose.connect(uri, { maxPoolSize: 10 }); }",
            "router.post('/api/v1/repositories/:repositoryId/reembed', analysisController.reembedRepository);"
        ];

        const docRes = await adapter.embedTexts(chunks, { taskType: "RETRIEVAL_DOCUMENT" });
        assert.equal(docRes.dimension, 3072);
        assert.equal(docRes.embeddings.length, 3);
        for (const vec of docRes.embeddings) {
            assert.equal(vec.length, 3072);
            assert.ok(vec.every((v) => typeof v === "number" && Number.isFinite(v)));
        }

        const queryRes = await adapter.embedTexts(["How is JWT authentication verified?"], {
            taskType: "RETRIEVAL_QUERY"
        });
        assert.equal(queryRes.dimension, 3072);
        assert.equal(queryRes.embeddings.length, 1);
        assert.ok(queryRes.embeddings[0].every((v) => typeof v === "number" && Number.isFinite(v)));

        const compat = isEmbeddingCompatible(
            {
                embedding: docRes.embeddings[0],
                embeddingProvider: "gemini",
                embeddingModel: "gemini-embedding-001",
                embeddingDimension: 3072,
                embeddingVersion: "v1",
                embeddingTaskType: "RETRIEVAL_DOCUMENT"
            },
            {
                provider: "gemini",
                model: "gemini-embedding-001",
                version: "v1",
                vector: queryRes.embeddings[0]
            }
        );
        assert.equal(compat.compatible, true);

        // API error handling (invalid key) must not leak key
        const badKey = "AIzaSyInvalidKeyForDay9Test000000";
        const badAdapter = new GeminiEmbeddingAdapter({
            apiKey: badKey,
            defaultModel: "gemini-embedding-001",
            defaultDimensions: 3072,
            timeoutMs: 10000,
            maxRetries: 0
        });
        await assert.rejects(
            () => badAdapter.embedTexts(["test"]),
            (err) => {
                assert.equal(err.message.includes(badKey), false);
                assert.equal(sanitizeMessage(err.message).includes(badKey), false);
                return err.statusCode >= 400;
            }
        );

        // Timeout handling
        const timeoutAdapter = new GeminiEmbeddingAdapter({
            apiKey: liveGeminiKey,
            defaultModel: "gemini-embedding-001",
            defaultDimensions: 3072,
            timeoutMs: 1,
            maxRetries: 0
        });
        await assert.rejects(
            () => timeoutAdapter.embedTexts(["timeout probe"]),
            (err) => err.statusCode === 504 || err.code === "AI_TIMEOUT"
        );
    });
});

// ---------------------------------------------------------------------------
// 2. Controlled Migration, Recovery, Rollback & HTTP Contract Verification
// ---------------------------------------------------------------------------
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

const rawTestUri = process.env.BODHI_TEST_MONGODB_URI;
const hasMongoUri = Boolean(rawTestUri && rawTestUri.trim());

describe("Day 9 Controlled Migration, Recovery & Rollback (Disposable MongoDB)", { skip: !hasMongoUri }, () => {
    let validated;
    let origProvider;
    let origKey;
    let origRetries;
    let origFetch;
    let server;

    before(async () => {
        validated = resolveIsolatedDisposableUri(rawTestUri, "day9_mig");
        await mongoose.connect(validated.uri, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 20000 });
        assert.equal(mongoose.connection.db.databaseName, validated.dbName);
        await mongoose.connection.db.dropDatabase();
        await ensureSnapshotIndexes();
        server = await new Promise((resolve) => {
            const s = app.listen(0, "127.0.0.1", () => resolve(s));
        });
    });

    after(async () => {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        if (mongoose.connection.readyState === 1 && validated) {
            assert.equal(mongoose.connection.db.databaseName, validated.dbName);
            await mongoose.connection.db.dropDatabase();
            await mongoose.disconnect();
        }
    });

    beforeEach(async () => {
        origProvider = env.EMBEDDING_PROVIDER;
        origKey = geminiAdapter.apiKey;
        origRetries = geminiAdapter.maxRetries;
        origFetch = global.fetch;

        const cols = await mongoose.connection.db.listCollections().toArray();
        for (const c of cols) await mongoose.connection.db.collection(c.name).deleteMany({});
    });

    const restoreEnv = () => {
        env.EMBEDDING_PROVIDER = origProvider;
        geminiAdapter.apiKey = origKey;
        geminiAdapter.maxRetries = origRetries;
        global.fetch = origFetch;
    };

    const seedControlledRepo = async () => {
        const repo = await Repository.create({
            owner: "bodhi",
            name: "day9-controlled-repo",
            fullName: "bodhi/day9-controlled-repo",
            githubRepoId: 99009,
            repoUrl: "https://github.com/bodhi/day9-controlled-repo",
            activeIndexVersion: 1,
            indexingStatus: "completed",
            embeddingMetadata: {
                provider: "local-hash",
                model: "deterministic-ngram-128d",
                dimension: 128,
                version: "v1"
            }
        });
        const file = await RepositoryFile.create({
            repositoryId: repo._id,
            indexVersion: 1,
            path: "src/auth/sessionGuard.js",
            name: "sessionGuard.js",
            extension: ".js",
            language: "JavaScript",
            category: "source",
            parseStatus: "parsed"
        });
        await CodeChunk.insertMany([
            {
                repositoryId: repo._id,
                indexVersion: 1,
                fileId: file._id,
                filePath: "src/auth/sessionGuard.js",
                chunkIndex: 0,
                chunkHash: "d9-0",
                startLine: 1,
                endLine: 6,
                content: "function verifySessionJwt(token) { return decodeJwt(token); }",
                embedding: makeUnitVec(128, 0),
                embeddingProvider: "local-hash",
                embeddingModel: "deterministic-ngram-128d",
                embeddingDimension: 128,
                embeddingVersion: "v1",
                embeddingTaskType: "RETRIEVAL_DOCUMENT"
            },
            {
                repositoryId: repo._id,
                indexVersion: 1,
                fileId: file._id,
                filePath: "src/auth/sessionGuard.js",
                chunkIndex: 1,
                chunkHash: "d9-1",
                startLine: 7,
                endLine: 12,
                content: "function refreshSessionCookie(res, user) { res.cookie('sid', user.id); }",
                embedding: makeUnitVec(128, 1),
                embeddingProvider: "local-hash",
                embeddingModel: "deterministic-ngram-128d",
                embeddingDimension: 128,
                embeddingVersion: "v1",
                embeddingTaskType: "RETRIEVAL_DOCUMENT"
            },
            {
                repositoryId: repo._id,
                indexVersion: 1,
                fileId: file._id,
                filePath: "src/auth/sessionGuard.js",
                chunkIndex: 2,
                chunkHash: "d9-2",
                startLine: 13,
                endLine: 18,
                content: "function revokeSessionToken(sessionId) { return sessionStore.delete(sessionId); }",
                embedding: makeUnitVec(128, 2),
                embeddingProvider: "local-hash",
                embeddingModel: "deterministic-ngram-128d",
                embeddingDimension: 128,
                embeddingVersion: "v1",
                embeddingTaskType: "RETRIEVAL_DOCUMENT"
            }
        ]);
        return repo;
    };

    it("verifies pre-migration retrieval, health/capabilities endpoints, failure recovery, migration idempotency, and local-hash rollback", async () => {
        const repo = await seedControlledRepo();
        const repoId = repo._id.toString();

        try {
            // 1. Pre-migration local-hash retrieval
            env.EMBEDDING_PROVIDER = "local-hash";
            const preRetrieval = await retrieveHybridContext(repo.toObject(), "verifySessionJwt");
            assert.equal(preRetrieval.retrieval.semanticStatus, "lexical_feature_hash");
            assert.equal(preRetrieval.retrieval.compatibleVectors, 3);
            assert.ok(preRetrieval.selectedChunks.length >= 1);

            // 2. Enable Gemini config & verify /health + /mentor/capabilities endpoints
            env.EMBEDDING_PROVIDER = "gemini";
            geminiAdapter.apiKey = "test-placeholder";
            geminiAdapter.maxRetries = 0;

            const healthRes = await requestJson(server, "GET", "/api/v1/health");
            assert.equal(healthRes.status, 200);
            assert.equal(healthRes.body.data.databaseReady, true);
            assert.equal(healthRes.body.data.ai.provider, "groq");

            const capRes = await requestJson(server, "GET", `/api/v1/repositories/${repoId}/mentor/capabilities`);
            assert.equal(capRes.status, 200);
            assert.equal(capRes.body.data.ai.activeProvider, "groq");
            assert.equal(capRes.body.data.ai.embeddings.provider, "gemini");
            assert.equal(capRes.body.data.ai.embeddings.model, "gemini-embedding-001");
            assert.equal(capRes.body.data.ai.embeddings.dimension, 3072);

            // 3. Gemini API failure mid-migration (batch 2 returns 429) -> preserves 128d chunks
            let callIdx = 0;
            global.fetch = async () => {
                callIdx += 1;
                if (callIdx === 1) {
                    return { ok: true, status: 200, json: async () => ({ embedding: { values: makeUnitVec(3072, 0) } }) };
                }
                return { ok: false, status: 429, json: async () => ({ error: { message: "Rate limit" } }) };
            };
            const apiFailRes = await reembedRepositoryChunks(repoId, { batchSize: 1 });
            assert.equal(apiFailRes.reembeddedCount, 0);
            assert.equal(apiFailRes.failedCount, 3);
            const afterApiFail = await CodeChunk.find({ repositoryId: repo._id }).lean();
            assert.ok(afterApiFail.every((c) => c.embeddingProvider === "local-hash" && c.embeddingDimension === 128));

            // 4. Partial bulkWrite failure -> mixed 3072d/128d chunks stay safe, retry finishes remaining chunk
            global.fetch = async (url, opts) => {
                const body = JSON.parse(opts.body);
                if (url.includes(":embedContent")) {
                    return { ok: true, status: 200, json: async () => ({ embedding: { values: makeUnitVec(3072, 0) } }) };
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        embeddings: body.requests.map((_, idx) => ({ values: makeUnitVec(3072, idx) }))
                    })
                };
            };

            const origBulkWrite = CodeChunk.bulkWrite.bind(CodeChunk);
            CodeChunk.bulkWrite = async (ops, opts) => {
                await origBulkWrite(ops.slice(0, 2), opts);
                throw new Error("Simulated partial bulkWrite failure");
            };
            const partialRes = await reembedRepositoryChunks(repoId);
            assert.equal(partialRes.reembeddedCount, 0);
            assert.match(partialRes.error, /Simulated partial bulkWrite failure/);
            CodeChunk.bulkWrite = origBulkWrite;

            // 5. Retry after partial bulkWrite, but fail repository.save()
            const origSave = Repository.prototype.save;
            Repository.prototype.save = async function () {
                throw new Error("Simulated metadata save failure");
            };
            await assert.rejects(() => reembedRepositoryChunks(repoId), /Simulated metadata save failure/);
            Repository.prototype.save = origSave;

            // 6. Retry via HTTP POST /api/v1/repositories/:id/reembed -> repairs metadata without re-calling Gemini
            const reembedHttpRes = await requestJson(server, "POST", `/api/v1/repositories/${repoId}/reembed`);
            assert.equal(reembedHttpRes.status, 200);
            assert.equal(reembedHttpRes.body.data.reembeddedCount, 0);
            assert.equal(reembedHttpRes.body.data.skippedCount, 3);
            assert.equal(reembedHttpRes.body.data.contract.provider, "gemini");
            assert.equal(reembedHttpRes.body.data.contract.dimension, 3072);

            // Verify GET /api/v1/repositories/:id metadata agrees with stored chunks
            const repoGetRes = await requestJson(server, "GET", `/api/v1/repositories/${repoId}`);
            assert.equal(repoGetRes.status, 200);
            assert.equal(repoGetRes.body.data.repository.embeddingMetadata.provider, "gemini");
            assert.equal(repoGetRes.body.data.repository.embeddingMetadata.dimension, 3072);

            // 7. Semantic retrieval selects compatible Gemini 3072d vectors
            const migratedRepo = await Repository.findById(repo._id).lean();
            const semRetrieval = await retrieveHybridContext(migratedRepo, "verifySessionJwt");
            assert.equal(semRetrieval.retrieval.semanticStatus, "active");
            assert.equal(semRetrieval.retrieval.embeddingProvider, "gemini");
            assert.equal(semRetrieval.retrieval.embeddingDimension, 3072);
            assert.equal(semRetrieval.retrieval.compatibleVectors, 3);
            assert.ok(semRetrieval.retrieval.selectedDenseCandidates >= 1);

            // 8. Repeated migration is idempotent
            const repeatRes = await reembedRepositoryChunks(repoId);
            assert.equal(repeatRes.reembeddedCount, 0);
            assert.equal(repeatRes.skippedCount, 3);

            // 9. Rollback to local-hash without immediate re-embedding
            env.EMBEDDING_PROVIDER = "local-hash";
            const rollbackRetrieval = await retrieveHybridContext(migratedRepo, "revokeSessionToken");
            assert.equal(rollbackRetrieval.retrieval.semanticStatus, "incompatible_index");
            assert.equal(rollbackRetrieval.retrieval.compatibleVectors, 0);
            assert.equal(rollbackRetrieval.retrieval.incompatibleVectors, 3);
            assert.ok(rollbackRetrieval.selectedChunks.some((c) => c.content.includes("revokeSessionToken")));
        } finally {
            restoreEnv();
        }
    });
});
