const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resolveIsolatedDisposableUri } = require("./helpers/disposableMongo");
const mongoose = require("mongoose");

process.env.BODHI_DISABLE_DOTENV = "1";
delete process.env.MONGODB_URI;

const env = require("../src/config/env");
const { ensureSnapshotIndexes } = require("../src/config/db");
const { geminiAdapter } = require("../src/services/ai/aiRouter.service");
const { reembedRepositoryChunks } = require("../src/modules/analysis/embedding.service");
const { retrieveHybridContext } = require("../src/modules/mentor/hybridRetrieval.service");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeChunk = require("../src/models/CodeChunk");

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

const rawTestUri = process.env.BODHI_TEST_MONGODB_URI;
const hasMongoUri = Boolean(rawTestUri && rawTestUri.trim());

describe("Day 7 Migration Safety & Failure-Injection (Disposable MongoDB)", { skip: !hasMongoUri }, () => {
    let validated;
    let origProvider;
    let origKey;
    let origRetries;
    let origFetch;

    before(async () => {
        validated = resolveIsolatedDisposableUri(rawTestUri, "day7_mig");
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

    const seedLocalHashRepo = async (githubRepoId = 77001) => {
        const repo = await Repository.create({
            owner: "bodhi",
            name: `mig-${githubRepoId}`,
            fullName: `bodhi/mig-${githubRepoId}`,
            githubRepoId,
            repoUrl: `https://github.com/bodhi/mig-${githubRepoId}`,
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
            path: "src/app.js",
            name: "app.js",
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
                filePath: "src/app.js",
                chunkIndex: 0,
                chunkHash: "m0",
                startLine: 1,
                endLine: 5,
                content: "function alphaHandler() { return 1; }",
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
                filePath: "src/app.js",
                chunkIndex: 1,
                chunkHash: "m1",
                startLine: 6,
                endLine: 10,
                content: "function betaHandler() { return 2; }",
                embedding: makeUnitVec(128, 1),
                embeddingProvider: "local-hash",
                embeddingModel: "deterministic-ngram-128d",
                embeddingDimension: 128,
                embeddingVersion: "v1",
                embeddingTaskType: "RETRIEVAL_DOCUMENT"
            }
        ]);
        return repo;
    };

    it("retains old 128d snapshot when Gemini fails before first batch, during later batch, or returns wrong-dim vectors", async () => {
        const repo = await seedLocalHashRepo(77001);
        env.EMBEDDING_PROVIDER = "gemini";
        geminiAdapter.apiKey = "test-placeholder";
        geminiAdapter.maxRetries = 0;

        try {
            // 1. Fail before first batch (401)
            global.fetch = async () => ({
                ok: false,
                status: 401,
                json: async () => ({ error: { message: "Invalid key" } })
            });
            const r1 = await reembedRepositoryChunks(repo._id.toString(), { batchSize: 1 });
            assert.equal(r1.reembeddedCount, 0);
            assert.equal(r1.failedCount, 2);

            // 2. Fail during batch 2 (429) after batch 1 succeeds
            let call = 0;
            global.fetch = async () => {
                call += 1;
                if (call === 1) {
                    return { ok: true, status: 200, json: async () => ({ embedding: { values: makeUnitVec(3072, 0) } }) };
                }
                return { ok: false, status: 429, json: async () => ({ error: { message: "Rate limit" } }) };
            };
            const r2 = await reembedRepositoryChunks(repo._id.toString(), { batchSize: 1 });
            assert.equal(r2.reembeddedCount, 0);
            assert.equal(r2.failedCount, 2);

            // 3. Wrong dimension (128 instead of 3072)
            global.fetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({ embedding: { values: makeUnitVec(128, 0) } })
            });
            const r3 = await reembedRepositoryChunks(repo._id.toString(), { batchSize: 1 });
            assert.equal(r3.reembeddedCount, 0);
            assert.equal(r3.failedCount, 2);

            // Verify all chunks in MongoDB are still intact 128d local-hash
            const chunks = await CodeChunk.find({ repositoryId: repo._id }).lean();
            assert.equal(chunks.length, 2);
            assert.ok(chunks.every((c) => c.embeddingProvider === "local-hash" && c.embeddingDimension === 128));

            // Old snapshot remains queryable via local-hash
            env.EMBEDDING_PROVIDER = "local-hash";
            const retrieval = await retrieveHybridContext(repo.toObject(), "alphaHandler");
            assert.ok(retrieval.selectedChunks.length >= 1);
        } finally {
            restoreEnv();
        }
    });

    it("handles mid-run AbortController interruption and snapshot activation save failure safely, and is idempotent", async () => {
        const repo = await seedLocalHashRepo(77002);
        env.EMBEDDING_PROVIDER = "gemini";
        geminiAdapter.apiKey = "test-placeholder";
        geminiAdapter.maxRetries = 0;

        try {
            // 4. Interruption before activation
            const abortController = new AbortController();
            let batchCalls = 0;
            global.fetch = async () => {
                batchCalls += 1;
                if (batchCalls === 1) {
                    abortController.abort(new Error("Process interrupted"));
                    return { ok: true, status: 200, json: async () => ({ embedding: { values: makeUnitVec(3072, 0) } }) };
                }
                return { ok: true, status: 200, json: async () => ({ embedding: { values: makeUnitVec(3072, 1) } }) };
            };

            await assert.rejects(
                () => reembedRepositoryChunks(repo._id.toString(), { batchSize: 1, signal: abortController.signal }),
                (err) => err.statusCode === 499 && err.code === "REQUEST_CANCELLED"
            );
            const afterAbort = await CodeChunk.find({ repositoryId: repo._id }).lean();
            assert.ok(afterAbort.every((c) => c.embeddingProvider === "local-hash" && c.embeddingDimension === 128));

            // 5. Snapshot activation (repository.save) fails after bulkWrite
            global.fetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    embeddings: [
                        { values: makeUnitVec(3072, 0) },
                        { values: makeUnitVec(3072, 1) }
                    ]
                })
            });
            const origSave = Repository.prototype.save;
            Repository.prototype.save = async function () {
                throw new Error("Simulated activation save failure");
            };
            try {
                await assert.rejects(() => reembedRepositoryChunks(repo._id.toString()), /Simulated activation save failure/);
            } finally {
                Repository.prototype.save = origSave;
            }

            // Re-running reembedRepositoryChunks is idempotent (0 stale chunks left)
            const idempotent = await reembedRepositoryChunks(repo._id.toString());
            assert.equal(idempotent.reembeddedCount, 0);
            assert.equal(idempotent.skippedCount, 2);
        } finally {
            restoreEnv();
        }
    });

    it("coalesces overlapping re-embedding requests for the same repositoryId", async () => {
        const repo = await seedLocalHashRepo(77003);
        env.EMBEDDING_PROVIDER = "gemini";
        geminiAdapter.apiKey = "test-placeholder";
        geminiAdapter.maxRetries = 0;

        let fetchCount = 0;
        global.fetch = async () => {
            fetchCount += 1;
            await new Promise((r) => setTimeout(r, 40));
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    embeddings: [
                        { values: makeUnitVec(3072, 0) },
                        { values: makeUnitVec(3072, 1) }
                    ]
                })
            };
        };

        try {
            const [resA, resB] = await Promise.all([
                reembedRepositoryChunks(repo._id.toString()),
                reembedRepositoryChunks(repo._id.toString())
            ]);
            assert.equal(fetchCount, 1);
            assert.equal(resA.reembeddedCount, 2);
            assert.equal(resB.reembeddedCount, 2);
        } finally {
            restoreEnv();
        }
    });
});
