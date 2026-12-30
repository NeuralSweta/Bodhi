const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { resolveIsolatedDisposableUri } = require("./helpers/disposableMongo");
const mongoose = require("mongoose");

process.env.BODHI_DISABLE_DOTENV = "1";
delete process.env.MONGODB_URI;

const env = require("../src/config/env");
const { ensureSnapshotIndexes } = require("../src/config/db");
const { sanitizeMessage } = require("../src/utils/logger");
const {
    geminiAdapter,
    getActiveEmbeddingContract,
    embedTexts
} = require("../src/services/ai/aiRouter.service");
const { reembedRepositoryChunks } = require("../src/modules/analysis/embedding.service");
const { retrieveHybridContext } = require("../src/modules/mentor/hybridRetrieval.service");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeChunk = require("../src/models/CodeChunk");

const BACKEND_DIR = path.resolve(__dirname, "..");

const makeUnitVec = (dims, hotIndex = 0) => {
    const vec = new Array(dims).fill(0);
    vec[hotIndex] = 1;
    return vec;
};

const runEnvProbe = (extraEnv) => {
    const script = [
        "const env = require('./src/config/env');",
        "const { getActiveEmbeddingContract } = require('./src/services/ai/aiRouter.service');",
        "const contract = getActiveEmbeddingContract();",
        "console.log(JSON.stringify({ nodeEnv: env.NODE_ENV, provider: env.EMBEDDING_PROVIDER, isGeminiConfigured: env.isGeminiConfigured, contractProvider: contract.provider, contractDimension: contract.dimension }));"
    ].join(" ");

    return spawnSync(process.execPath, ["-e", script], {
        cwd: BACKEND_DIR,
        env: {
            ...process.env,
            BODHI_DISABLE_DOTENV: "1",
            MONGODB_URI: "",
            GEMINI_API_KEY: "",
            ...extraEnv
        },
        encoding: "utf8"
    });
};

// ---------------------------------------------------------------------------
// 1. Fail-Closed Gemini Configuration & Credential Redaction
// ---------------------------------------------------------------------------
describe("Day 8 Fail-Closed Gemini Configuration", () => {
    it("fails production startup with a clear error when EMBEDDING_PROVIDER=gemini and GEMINI_API_KEY is missing", () => {
        const res = runEnvProbe({
            NODE_ENV: "production",
            EMBEDDING_PROVIDER: "gemini",
            GEMINI_API_KEY: ""
        });

        assert.notEqual(res.status, 0);
        assert.match(res.stderr, /GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini in production/);
        assert.equal(res.stderr.includes("local-hash"), false);
    });

    it("starts cleanly in production when EMBEDDING_PROVIDER=gemini and GEMINI_API_KEY is configured", () => {
        const fakeKey = "AIzaSyTestPlaceholderKey123456";
        const res = runEnvProbe({
            NODE_ENV: "production",
            EMBEDDING_PROVIDER: "gemini",
            GEMINI_API_KEY: fakeKey
        });

        assert.equal(res.status, 0, res.stderr);
        const parsed = JSON.parse(res.stdout.trim());
        assert.equal(parsed.nodeEnv, "production");
        assert.equal(parsed.isGeminiConfigured, true);
        assert.equal(parsed.contractProvider, "gemini");
        assert.equal(parsed.contractDimension, 3072);
        assert.equal(res.stdout.includes(fakeKey), false);
        assert.equal(res.stderr.includes(fakeKey), false);
    });

    it("preserves explicit fallback mode in development/test when GEMINI_API_KEY is missing and AI_ENABLE_FALLBACK=true", () => {
        const devRes = runEnvProbe({
            NODE_ENV: "development",
            EMBEDDING_PROVIDER: "gemini",
            GEMINI_API_KEY: "",
            AI_ENABLE_FALLBACK: "true"
        });

        assert.equal(devRes.status, 0, devRes.stderr);
        const parsed = JSON.parse(devRes.stdout.trim());
        assert.equal(parsed.nodeEnv, "development");
        assert.equal(parsed.isGeminiConfigured, false);
        assert.equal(parsed.contractProvider, "local-hash");
        assert.equal(parsed.contractDimension, 128);
    });

    it("enforces fail-closed contract & embedTexts in strict mode and redacts Gemini keys in logs", async () => {
        const origNodeEnv = env.NODE_ENV;
        const origProvider = env.EMBEDDING_PROVIDER;
        const origFallback = env.AI_ENABLE_FALLBACK;
        const origKey = geminiAdapter.apiKey;

        try {
            env.EMBEDDING_PROVIDER = "gemini";
            geminiAdapter.apiKey = "";

            // Production strict mode rejects silent local-hash fallback
            env.NODE_ENV = "production";
            env.AI_ENABLE_FALLBACK = true;
            assert.throws(
                () => getActiveEmbeddingContract(),
                (err) => err.statusCode === 503 && err.code === "EMBEDDING_NOT_CONFIGURED"
            );
            await assert.rejects(
                () => embedTexts(["hello world"]),
                (err) => err.statusCode === 503 && err.code === "EMBEDDING_NOT_CONFIGURED"
            );

            // Non-production with AI_ENABLE_FALLBACK=false also fails closed
            env.NODE_ENV = "test";
            env.AI_ENABLE_FALLBACK = false;
            assert.throws(
                () => getActiveEmbeddingContract(),
                (err) => err.statusCode === 503 && err.code === "EMBEDDING_NOT_CONFIGURED"
            );

            // Non-production with AI_ENABLE_FALLBACK=true falls back cleanly when not strict
            env.AI_ENABLE_FALLBACK = true;
            assert.equal(getActiveEmbeddingContract().provider, "local-hash");
            const fallbackRes = await embedTexts(["hello world"], { taskType: "RETRIEVAL_QUERY" });
            assert.equal(fallbackRes.provider, "local-hash");
            assert.equal(fallbackRes.fallbackUsed, true);
            assert.equal(fallbackRes.fallbackReason, "gemini_not_configured");

            // Explicit strict:true still fails even in test mode
            await assert.rejects(
                () => embedTexts(["hello world"], { strict: true }),
                (err) => err.statusCode === 503 && err.code === "EMBEDDING_NOT_CONFIGURED"
            );

            // Logger credential redaction for Gemini API keys
            const redacted = sanitizeMessage("Request failed with key AIzaSySecretExampleKey123456789");
            assert.equal(redacted.includes("AIzaSySecretExampleKey123456789"), false);
            assert.ok(redacted.includes("***"));
        } finally {
            env.NODE_ENV = origNodeEnv;
            env.EMBEDDING_PROVIDER = origProvider;
            env.AI_ENABLE_FALLBACK = origFallback;
            geminiAdapter.apiKey = origKey;
        }
    });
});

// ---------------------------------------------------------------------------
// 2. Partial bulkWrite Recovery & Repository Metadata Save Failure Recovery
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

describe("Day 8 Partial bulkWrite & Metadata Save Recovery (Disposable MongoDB)", { skip: !hasMongoUri }, () => {
    let validated;
    let origProvider;
    let origKey;
    let origRetries;
    let origFetch;

    before(async () => {
        validated = resolveIsolatedDisposableUri(rawTestUri, "day8_mig");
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

    const seedRepoWithChunks = async (githubRepoId, count = 3) => {
        const repo = await Repository.create({
            owner: "bodhi",
            name: `day8-${githubRepoId}`,
            fullName: `bodhi/day8-${githubRepoId}`,
            githubRepoId,
            repoUrl: `https://github.com/bodhi/day8-${githubRepoId}`,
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
            path: "src/service.js",
            name: "service.js",
            extension: ".js",
            language: "JavaScript",
            category: "source",
            parseStatus: "parsed"
        });

        const docs = [];
        for (let i = 0; i < count; i++) {
            docs.push({
                repositoryId: repo._id,
                indexVersion: 1,
                fileId: file._id,
                filePath: "src/service.js",
                chunkIndex: i,
                chunkHash: `h-${githubRepoId}-${i}`,
                startLine: i * 5 + 1,
                endLine: (i + 1) * 5,
                content: `function handler${i}() { return "token_${i}"; }`,
                embedding: makeUnitVec(128, i),
                embeddingProvider: "local-hash",
                embeddingModel: "deterministic-ngram-128d",
                embeddingDimension: 128,
                embeddingVersion: "v1",
                embeddingTaskType: "RETRIEVAL_DOCUMENT"
            });
        }
        await CodeChunk.insertMany(docs);
        return repo;
    };

    it("recovers safely from partial CodeChunk.bulkWrite failure without corrupting retrieval or duplicating chunks", async () => {
        const repo = await seedRepoWithChunks(88001, 3);
        env.EMBEDDING_PROVIDER = "gemini";
        geminiAdapter.apiKey = "test-placeholder";
        geminiAdapter.maxRetries = 0;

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
            // Simulate partial bulkWrite: first 2 ops succeed in MongoDB, 3rd op fails
            await origBulkWrite(ops.slice(0, 2), opts);
            const err = new Error("Simulated partial bulkWrite failure on op 3");
            err.name = "MongoBulkWriteError";
            throw err;
        };

        try {
            const partialRes = await reembedRepositoryChunks(repo._id.toString());
            assert.equal(partialRes.reembeddedCount, 0);
            assert.equal(partialRes.failedCount, 3);
            assert.match(partialRes.error, /Simulated partial bulkWrite failure/);

            // Restore real bulkWrite
            CodeChunk.bulkWrite = origBulkWrite;

            // Verify mixed 3072d (2 chunks) + 128d (1 chunk) state in MongoDB
            const mixedChunks = await CodeChunk.find({ repositoryId: repo._id }).sort({ chunkIndex: 1 }).lean();
            assert.equal(mixedChunks.length, 3);
            assert.equal(mixedChunks[0].embeddingDimension, 3072);
            assert.equal(mixedChunks[1].embeddingDimension, 3072);
            assert.equal(mixedChunks[2].embeddingDimension, 128);

            // Retrieval under gemini (3072d) must ignore 128d chunk for vector score & still query active repo
            const geminiRetrieval = await retrieveHybridContext(repo.toObject(), "handler2 token_2");
            assert.ok(geminiRetrieval.selectedChunks.length >= 1);
            assert.equal(geminiRetrieval.retrieval.compatibleVectors, 2);
            assert.equal(geminiRetrieval.retrieval.incompatibleVectors, 1);
            assert.ok(geminiRetrieval.selectedChunks.some((c) => c.content.includes("handler2")));

            // Retrieval under local-hash (128d) must ignore 3072d chunks for vector score & remain queryable
            env.EMBEDDING_PROVIDER = "local-hash";
            const localRetrieval = await retrieveHybridContext(repo.toObject(), "handler0");
            assert.ok(localRetrieval.selectedChunks.length >= 1);
            assert.equal(localRetrieval.retrieval.compatibleVectors, 1);
            assert.equal(localRetrieval.retrieval.incompatibleVectors, 2);

            // Retry migration under gemini: only the 1 remaining stale chunk is updated
            env.EMBEDDING_PROVIDER = "gemini";
            const retryRes = await reembedRepositoryChunks(repo._id.toString());
            assert.equal(retryRes.reembeddedCount, 1);
            assert.equal(retryRes.skippedCount, 2);
            assert.equal(retryRes.failedCount, 0);

            // Repeat migration: idempotent, 0 stale chunks, no duplicates
            const repeatRes = await reembedRepositoryChunks(repo._id.toString());
            assert.equal(repeatRes.reembeddedCount, 0);
            assert.equal(repeatRes.skippedCount, 3);

            const finalChunks = await CodeChunk.find({ repositoryId: repo._id }).lean();
            const finalRepo = await Repository.findById(repo._id).lean();
            assert.equal(finalChunks.length, 3);
            assert.ok(finalChunks.every((c) => c.indexVersion === 1 && c.embeddingProvider === "gemini" && c.embeddingDimension === 3072 && c.embeddingVersion === "v1"));
            assert.equal(finalRepo.embeddingMetadata.provider, "gemini");
            assert.equal(finalRepo.embeddingMetadata.dimension, 3072);
            assert.equal(finalRepo.embeddingMetadata.version, "v1");
        } finally {
            CodeChunk.bulkWrite = origBulkWrite;
            restoreEnv();
        }
    });

    it("detects and repairs repository.embeddingMetadata inconsistency when CodeChunk writes succeed but repository.save() fails", async () => {
        const repo = await seedRepoWithChunks(88002, 2);
        env.EMBEDDING_PROVIDER = "gemini";
        geminiAdapter.apiKey = "test-placeholder";
        geminiAdapter.maxRetries = 0;

        let fetchCalls = 0;
        global.fetch = async (url, opts) => {
            fetchCalls += 1;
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

        const origSave = Repository.prototype.save;
        Repository.prototype.save = async function () {
            throw new Error("Simulated repository.save failure");
        };

        try {
            await assert.rejects(
                () => reembedRepositoryChunks(repo._id.toString()),
                /Simulated repository\.save failure/
            );
            Repository.prototype.save = origSave;

            // Verify transient inconsistency: chunks are 3072d gemini, repo metadata is still 128d local-hash
            const chunksAfterFail = await CodeChunk.find({ repositoryId: repo._id }).lean();
            const repoAfterFail = await Repository.findById(repo._id).lean();
            assert.ok(chunksAfterFail.every((c) => c.embeddingProvider === "gemini" && c.embeddingDimension === 3072));
            assert.equal(repoAfterFail.embeddingMetadata.provider, "local-hash");
            assert.equal(repoAfterFail.embeddingMetadata.dimension, 128);

            // Retrieval still works even while metadata is stale
            const retrieval = await retrieveHybridContext(repoAfterFail, "handler0");
            assert.equal(retrieval.retrieval.semanticStatus, "active");
            assert.equal(retrieval.retrieval.compatibleVectors, 2);

            // Retry repairs repository.embeddingMetadata WITHOUT re-calling Gemini embedding API
            const callsBeforeRetry = fetchCalls;
            const retryRes = await reembedRepositoryChunks(repo._id.toString());
            assert.equal(fetchCalls, callsBeforeRetry);
            assert.equal(retryRes.reembeddedCount, 0);
            assert.equal(retryRes.skippedCount, 2);

            const repoAfterRetry = await Repository.findById(repo._id).lean();
            assert.equal(repoAfterRetry.embeddingMetadata.provider, "gemini");
            assert.equal(repoAfterRetry.embeddingMetadata.model, "gemini-embedding-001");
            assert.equal(repoAfterRetry.embeddingMetadata.dimension, 3072);
            assert.equal(repoAfterRetry.embeddingMetadata.version, "v1");
        } finally {
            Repository.prototype.save = origSave;
            restoreEnv();
        }
    });
});
