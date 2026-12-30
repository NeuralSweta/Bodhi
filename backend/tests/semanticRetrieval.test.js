const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resolveIsolatedDisposableUri } = require("./helpers/disposableMongo");
const mongoose = require("mongoose");

process.env.BODHI_DISABLE_DOTENV = "1";
delete process.env.MONGODB_URI;

const { ensureSnapshotIndexes } = require("../src/config/db");
const { OpenAICompatibleAdapter } = require("../src/services/ai/openAICompatibleAdapter");
const {
    EMBEDDING_CONTRACT_VERSION,
    getActiveEmbeddingContract,
    embedTexts
} = require("../src/services/ai/aiRouter.service");
const { computeLocalEmbedding, LOCAL_EMBEDDING_DIMS } = require("../src/services/ai/aiProvider.interface");
const { chunkSourceFileWithReport } = require("../src/intelligence/chunking/astChunker");
const {
    isEmbeddingCompatible,
    rankChunkCandidates,
    retrieveHybridContext
} = require("../src/modules/mentor/hybridRetrieval.service");
const { isChunkCompatibleWithContract, reembedRepositoryChunks } = require("../src/modules/analysis/embedding.service");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeChunk = require("../src/models/CodeChunk");
const CodeSymbol = require("../src/models/CodeSymbol");
const CodeRelationship = require("../src/models/CodeRelationship");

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
// Phase 3: Offline Deterministic Embedding & Semantic Retrieval Unit Tests
// ---------------------------------------------------------------------------
describe("Day 4 Embedding Contract & Semantic Retrieval (Offline)", () => {
    it("generates consistent local-hash embeddings matching astChunker and active contract", async () => {
        const contract = getActiveEmbeddingContract();
        assert.equal(contract.provider, "local-hash");
        assert.equal(contract.model, "deterministic-ngram-128d");
        assert.equal(contract.dimension, LOCAL_EMBEDDING_DIMS);
        assert.equal(contract.version, EMBEDDING_CONTRACT_VERSION);

        const embedRes = await embedTexts(["function verifyJwtToken(token) { return jwt.verify(token, secret); }"]);
        assert.equal(embedRes.provider, contract.provider);
        assert.equal(embedRes.model, contract.model);
        assert.equal(embedRes.dimension, 128);
        assert.equal(embedRes.embeddings[0].length, 128);
        assert.ok(embedRes.embeddings[0].every(Number.isFinite));

        const chunkReport = chunkSourceFileWithReport({
            filePath: "src/auth.js",
            language: "JavaScript",
            content: "function verifyJwtToken(token) {\n  return jwt.verify(token, secret);\n}\n",
            symbols: [{ name: "verifyJwtToken", type: "function", startLine: 1, endLine: 3 }]
        });
        assert.equal(chunkReport.chunks.length, 1);
        const chunk = chunkReport.chunks[0];
        assert.equal(chunk.embeddingProvider, contract.provider);
        assert.equal(chunk.embeddingModel, contract.model);
        assert.equal(chunk.embeddingDimension, 128);
        assert.equal(chunk.embeddingVersion, contract.version);

        const compat = isEmbeddingCompatible(chunk, {
            provider: embedRes.provider,
            model: embedRes.model,
            version: embedRes.version,
            vector: embedRes.embeddings[0]
        });
        assert.equal(compat.compatible, true);
    });

    it("validates OpenAICompatibleAdapter.createEmbeddings ordering, malformed payloads, and NaN vectors", async () => {
        const origFetch = global.fetch;
        const adapter = new OpenAICompatibleAdapter({
            name: "openai",
            baseURL: "https://api.openai.com/v1",
            apiKey: "test-placeholder",
            defaultModel: "text-embedding-3-small",
            timeoutMs: 2000,
            maxRetries: 0
        });

        try {
            // Out-of-order index sorting
            global.fetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    data: [
                        { index: 1, embedding: [0.2, 0.8] },
                        { index: 0, embedding: [0.9, 0.1] }
                    ]
                })
            });
            const ordered = await adapter.createEmbeddings(["first", "second"], { model: "text-embedding-3-small" });
            assert.deepEqual(ordered, [[0.9, 0.1], [0.2, 0.8]]);

            // Mismatched batch dimensions
            global.fetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    data: [
                        { index: 0, embedding: [0.1, 0.2] },
                        { index: 1, embedding: [0.1, 0.2, 0.3] }
                    ]
                })
            });
            await assert.rejects(
                () => adapter.createEmbeddings(["a", "b"], { model: "text-embedding-3-small" }),
                (err) => err.code === "AI_EMPTY_RESPONSE"
            );

            // Non-finite NaN vector
            global.fetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    data: [{ index: 0, embedding: [0.1, Number.NaN] }]
                })
            });
            await assert.rejects(
                () => adapter.createEmbeddings(["a"], { model: "text-embedding-3-small" }),
                (err) => err.code === "AI_EMPTY_RESPONSE"
            );
        } finally {
            global.fetch = origFetch;
        }
    });

    it("rejects version, model, provider, dimension, and NaN mismatches in isEmbeddingCompatible", () => {
        const baseQuery = {
            provider: "local-hash",
            model: "deterministic-ngram-128d",
            version: "v1",
            vector: new Array(128).fill(0.05)
        };
        const baseChunk = {
            embedding: new Array(128).fill(0.05),
            embeddingProvider: "local-hash",
            embeddingModel: "deterministic-ngram-128d",
            embeddingDimension: 128,
            embeddingVersion: "v1"
        };

        assert.equal(isEmbeddingCompatible(baseChunk, baseQuery).compatible, true);
        assert.equal(isEmbeddingCompatible({ ...baseChunk, embeddingVersion: "v0" }, baseQuery).reason, "version_mismatch");
        assert.equal(isEmbeddingCompatible({ ...baseChunk, embeddingModel: "local-hash-128" }, baseQuery).reason, "model_mismatch");
        assert.equal(isEmbeddingCompatible({ ...baseChunk, embeddingProvider: "openai" }, baseQuery).reason, "provider_mismatch");
        assert.equal(isEmbeddingCompatible({ ...baseChunk, embedding: [0.1, 0.2] }, baseQuery).reason, "dimension_mismatch");
        assert.equal(
            isEmbeddingCompatible({ ...baseChunk, embedding: [Number.NaN, ...new Array(127).fill(0.05)] }, baseQuery).reason,
            "invalid_vector_values"
        );
    });

    it("ranks semantically matching chunks above distractors and falls back cleanly on incompatible vectors", () => {
        const queryVec = [1, 0, 0, 0];
        const queryMeta = { provider: "openai", model: "text-embedding-3-small", version: "v1", vector: queryVec };

        const { ranked, vectorStats } = rankChunkCandidates({
            candidates: [
                {
                    chunk: {
                        _id: "c_distractor",
                        filePath: "src/billing.js",
                        content: "function calculateInvoice() {}",
                        embedding: [0, 1, 0, 0],
                        embeddingProvider: "openai",
                        embeddingModel: "text-embedding-3-small",
                        embeddingDimension: 4,
                        embeddingVersion: "v1"
                    },
                    reasons: new Set(["Path match"])
                },
                {
                    chunk: {
                        _id: "c_semantic",
                        filePath: "src/sessionGuard.js",
                        content: "function validateBearerCredential() {}",
                        embedding: [0.98, 0.02, 0, 0],
                        embeddingProvider: "openai",
                        embeddingModel: "text-embedding-3-small",
                        embeddingDimension: 4,
                        embeddingVersion: "v1"
                    },
                    reasons: new Set(["Vector similarity candidate"])
                }
            ],
            entities: { tokens: [], exactSymbols: [], lineNumbers: [] },
            fileScoreMap: new Map(),
            seedPathsSet: new Set(),
            neighborPathsSet: new Set(),
            queryEmbedMeta: queryMeta
        });

        assert.equal(vectorStats.compatibleVectors, 2);
        assert.equal(vectorStats.incompatibleVectors, 0);
        assert.equal(ranked[0].chunk._id, "c_semantic");
    });

    it("detects legacy/stale chunks and preserves existing embeddings on partial reembed failure", async () => {
        const contract = getActiveEmbeddingContract();
        assert.equal(
            isChunkCompatibleWithContract(
                {
                    embedding: new Array(128).fill(0.1),
                    embeddingProvider: "local-hash",
                    embeddingModel: "local-hash-128",
                    embeddingVersion: "v1"
                },
                contract
            ),
            false
        );

        const origRepoFind = Repository.findById;
        const origChunkFind = CodeChunk.find;
        const origBulkWrite = CodeChunk.bulkWrite;
        let bulkWriteCalls = 0;

        Repository.findById = async () => ({
            _id: "repo1",
            activeIndexVersion: 1,
            embeddingMetadata: null,
            save: async () => {}
        });
        CodeChunk.find = () => ({
            select: () => ({
                lean: async () => [
                    {
                        _id: "stale1",
                        filePath: "src/a.js",
                        content: "const a = 1;",
                        embedding: [0.1],
                        embeddingProvider: "local-hash",
                        embeddingModel: "local-hash-128",
                        embeddingVersion: "v1"
                    }
                ]
            })
        });
        CodeChunk.bulkWrite = async () => {
            bulkWriteCalls += 1;
            throw new Error("Simulated Mongo write error");
        };

        try {
            const res = await reembedRepositoryChunks("repo1");
            assert.equal(bulkWriteCalls, 1);
            assert.equal(res.reembeddedCount, 0);
            assert.equal(res.failedCount, 1);
            assert.match(res.error, /Simulated Mongo write error/);
        } finally {
            Repository.findById = origRepoFind;
            CodeChunk.find = origChunkFind;
            CodeChunk.bulkWrite = origBulkWrite;
        }
    });
});

// ---------------------------------------------------------------------------
// Phase 4: Deterministic Retrieval Quality Benchmark
// ---------------------------------------------------------------------------
describe("Day 4 Semantic vs. Lexical Retrieval Benchmark", () => {
    const CORPUS = [
        {
            _id: "b1",
            filePath: "backend/src/modules/auth/auth.service.js",
            symbolName: "loginUser",
            content: "async function loginUser({ email, password }) { const user = await User.findOne({ email }); const ok = await bcrypt.compare(password, user.passwordHash); return signJwt(user); }",
            summary: "Validates user credentials against passwordHash and signs JWT session token"
        },
        {
            _id: "b2",
            filePath: "backend/src/middleware/authMiddleware.js",
            symbolName: "verifyJwtToken",
            content: "function verifyJwtToken(req, res, next) { const token = req.headers.authorization?.split(' ')[1]; req.user = jwt.verify(token, env.JWT_SECRET); next(); }",
            summary: "Express middleware verifying Bearer JWT authorization headers"
        },
        {
            _id: "b3",
            filePath: "backend/src/app.js",
            symbolName: "createExpressApp",
            content: "app.use(cors()); app.use(express.json()); app.use('/api/v1/auth', authRoutes); app.use(errorHandler);",
            summary: "Mounts Express middleware, /api/v1/auth routes, and error handler"
        },
        {
            _id: "b4",
            filePath: "backend/src/modules/auth/auth.routes.js",
            symbolName: "authRouter",
            content: "router.post('/login', validateRequest(loginSchema), authController.login); router.post('/register', authController.register);",
            summary: "Defines /login and /register HTTP POST routes"
        },
        {
            _id: "b5",
            filePath: "backend/src/config/db.js",
            symbolName: "connectDatabase",
            content: "async function connectDatabase() { await mongoose.connect(env.MONGODB_URI); await ensureSnapshotIndexes(); }",
            summary: "Connects Mongoose to MongoDB and ensures snapshot indexes"
        }
    ].map((c) => ({
        ...c,
        embedding: computeLocalEmbedding(`${c.filePath}\n${c.summary}\n${c.content}`),
        embeddingProvider: "local-hash",
        embeddingModel: "deterministic-ngram-128d",
        embeddingDimension: 128,
        embeddingVersion: "v1"
    }));

    const QUERIES = [
        { q: "How are user credentials checked before issuing a session token?", expectedPath: "backend/src/modules/auth/auth.service.js", category: "different_wording" },
        { q: "What is the responsibility of verifyJwtToken?", expectedPath: "backend/src/middleware/authMiddleware.js", category: "function_responsibility" },
        { q: "How does app.js connect authentication routes and middleware?", expectedPath: "backend/src/app.js", category: "file_relationships" },
        { q: "Where is the POST /login endpoint wired to controller?", expectedPath: "backend/src/modules/auth/auth.routes.js", category: "auth_request_flow" },
        { q: "How does Kubernetes Helm chart configure pod autoscaling?", expectedPath: null, category: "unsupported" }
    ];

    it("measures Recall@1, Recall@5, MRR, semantic vs lexical contribution, and unsupported queries", () => {
        const startedAt = Date.now();
        let recall1 = 0;
        let recall5 = 0;
        let rrSum = 0;
        let answerable = 0;
        let unsupported = 0;
        let semanticTopHits = 0;
        let fallbackCount = 0;

        for (const item of QUERIES) {
            const qVec = computeLocalEmbedding(item.q);
            const tokens = item.q.toLowerCase().match(/[a-z0-9]{3,}/g) || [];
            const { ranked, vectorStats } = rankChunkCandidates({
                candidates: CORPUS.map((chunk) => ({ chunk, reasons: new Set(["Corpus"]) })),
                entities: { tokens, exactSymbols: [], lineNumbers: [] },
                fileScoreMap: new Map(),
                seedPathsSet: new Set(),
                neighborPathsSet: new Set(),
                queryEmbedMeta: {
                    provider: "local-hash",
                    model: "deterministic-ngram-128d",
                    version: "v1",
                    vector: qVec
                }
            });

            if (vectorStats.compatibleVectors === 0) fallbackCount += 1;

            if (!item.expectedPath) {
                unsupported += 1;
                continue;
            }

            answerable += 1;
            const idx = ranked.findIndex((r) => r.chunk.filePath === item.expectedPath);
            if (idx === 0) recall1 += 1;
            if (idx >= 0 && idx < 5) recall5 += 1;
            if (idx >= 0) rrSum += 1 / (idx + 1);

            // Check pure vector ranking contribution
            const vecTop = [...CORPUS]
                .map((c) => ({
                    path: c.filePath,
                    sim: c.embedding.reduce((acc, v, i) => acc + v * qVec[i], 0)
                }))
                .sort((a, b) => b.sim - a.sim)[0];
            if (vecTop?.path === item.expectedPath) semanticTopHits += 1;
        }

        const metrics = {
            answerableQueries: answerable,
            unsupportedQueries: unsupported,
            recallAt1: Number((recall1 / answerable).toFixed(4)),
            recallAt5: Number((recall5 / answerable).toFixed(4)),
            mrr: Number((rrSum / answerable).toFixed(4)),
            semanticTop1Rate: Number((semanticTopHits / answerable).toFixed(4)),
            fallbackFrequency: Number((fallbackCount / QUERIES.length).toFixed(4)),
            avgRetrievalLatencyMs: Number(((Date.now() - startedAt) / QUERIES.length).toFixed(2)),
            limitation: "Uses 5-file deterministic corpus with local-hash 128d feature vectors (no live dense neural embeddings)"
        };
        console.log(`# [DAY4_SEMANTIC_BENCHMARK] ${JSON.stringify(metrics)}`);

        assert.equal(metrics.recallAt5, 1);
        assert.ok(metrics.mrr >= 0.75);
        assert.equal(metrics.fallbackFrequency, 0);
    });
});

// ---------------------------------------------------------------------------
// Phase 3b: Live Disposable MongoDB Semantic Vector Scan Integration Tests
// ---------------------------------------------------------------------------
const rawTestUri = process.env.BODHI_TEST_MONGODB_URI;
const hasMongoUri = Boolean(rawTestUri && rawTestUri.trim());

describe("Day 4 Live MongoDB Semantic Vector Scan & Re-embedding", { skip: !hasMongoUri }, () => {
    let validated;
    let repo;

    before(async () => {
        validated = resolveIsolatedDisposableUri(rawTestUri, "day4_sem");
        await mongoose.connect(validated.uri, {
            serverSelectionTimeoutMS: 5000,
            socketTimeoutMS: 20000
        });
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

    it("executes real MongoDB vectorScanCandidates with compatibleVectors > 0 and syncs embedding index", async () => {
        const indexes = await mongoose.connection.db.collection("code_chunks").indexes();
        assert.equal(
            indexes.some(
                (idx) =>
                    idx.key.repositoryId === 1 &&
                    idx.key.indexVersion === 1 &&
                    idx.key.embeddingProvider === 1 &&
                    idx.key.embeddingModel === 1 &&
                    idx.key.embeddingDimension === 1
            ),
            true
        );

        repo = await Repository.create({
            owner: "bodhi",
            name: "semantic-mongo-test",
            fullName: "bodhi/semantic-mongo-test",
            githubRepoId: 88001,
            repoUrl: "https://github.com/bodhi/semantic-mongo-test",
            activeIndexVersion: 1,
            indexingStatus: "completed"
        });

        const file = await RepositoryFile.create({
            repositoryId: repo._id,
            indexVersion: 1,
            path: "src/auth.js",
            name: "auth.js",
            extension: ".js",
            language: "JavaScript",
            category: "source",
            parseStatus: "parsed"
        });

        const code = "function verifyBearerToken(header) { return jwt.verify(header, secret); }";
        const report = chunkSourceFileWithReport({
            filePath: "src/auth.js",
            language: "JavaScript",
            content: code,
            symbols: [{ name: "verifyBearerToken", type: "function", startLine: 1, endLine: 1 }]
        });

        await CodeChunk.create({
            ...report.chunks[0],
            repositoryId: repo._id,
            fileId: file._id
        });
        await CodeSymbol.create({
            repositoryId: repo._id,
            indexVersion: 1,
            fileId: file._id,
            filePath: "src/auth.js",
            name: "verifyBearerToken",
            type: "function",
            language: "JavaScript",
            startLine: 1,
            endLine: 1
        });
        await CodeRelationship.create({
            repositoryId: repo._id,
            indexVersion: 1,
            sourceFileId: file._id,
            sourceFilePath: "src/auth.js",
            targetModule: "jsonwebtoken",
            relationshipType: "imports"
        });

        const result = await retrieveHybridContext(repo.toObject(), "How does verifyBearerToken validate JWT?");
        assert.ok(result.retrieval.vectorScanCount >= 1);
        assert.ok(result.retrieval.compatibleVectors >= 1);
        assert.equal(result.retrieval.incompatibleVectors, 0);
        assert.equal(result.retrieval.semanticStatus, "lexical_feature_hash");
        assert.equal(result.retrieval.semanticFallbackReason, null);
        assert.equal(result.selectedChunks[0].filePath, "src/auth.js");
    });

    it("detects incompatible stored embeddings and migrates them via reembedRepositoryChunks", async () => {
        repo = await Repository.create({
            owner: "bodhi",
            name: "reembed-mongo-test",
            fullName: "bodhi/reembed-mongo-test",
            githubRepoId: 88002,
            repoUrl: "https://github.com/bodhi/reembed-mongo-test",
            activeIndexVersion: 1,
            indexingStatus: "completed"
        });

        const file = await RepositoryFile.create({
            repositoryId: repo._id,
            indexVersion: 1,
            path: "src/legacy.js",
            name: "legacy.js",
            extension: ".js",
            language: "JavaScript",
            category: "source",
            parseStatus: "parsed"
        });

        const code = "function legacyHandler() { return 'ok'; }";
        await CodeChunk.create({
            repositoryId: repo._id,
            indexVersion: 1,
            fileId: file._id,
            filePath: "src/legacy.js",
            chunkIndex: 0,
            chunkHash: "legacy-0",
            startLine: 1,
            endLine: 1,
            content: code,
            embedding: computeLocalEmbedding(code),
            embeddingProvider: "local-hash",
            embeddingModel: "local-hash-128",
            embeddingDimension: 128,
            embeddingVersion: "v1"
        });

        const before = await retrieveHybridContext(repo.toObject(), "legacyHandler");
        assert.equal(before.retrieval.vectorScanCount, 0);
        assert.equal(before.retrieval.semanticStatus, "incompatible_index");
        assert.equal(before.retrieval.semanticFallbackReason, "model_mismatch");
        assert.equal(before.selectedChunks.length, 1);

        const migrated = await reembedRepositoryChunks(repo._id.toString());
        assert.equal(migrated.reembeddedCount, 1);
        assert.equal(migrated.failedCount, 0);

        const after = await retrieveHybridContext(repo.toObject(), "legacyHandler");
        assert.equal(after.retrieval.vectorScanCount, 1);
        assert.equal(after.retrieval.compatibleVectors, 1);
        assert.equal(after.retrieval.incompatibleVectors, 0);
        assert.equal(after.retrieval.semanticStatus, "lexical_feature_hash");
    });
});
