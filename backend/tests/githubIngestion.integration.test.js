const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resolveIsolatedDisposableUri } = require("./helpers/disposableMongo");
const mongoose = require("mongoose");

// Never load backend/.env or read MONGODB_URI, even indirectly.
process.env.BODHI_DISABLE_DOTENV = "1";
delete process.env.MONGODB_URI;

const env = require("../src/config/env");
const { ensureSnapshotIndexes } = require("../src/config/db");
const { githubClient } = require("../services/githubService");
const Repository = require("../src/models/Repository");
const AnalysisJob = require("../src/models/AnalysisJob");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeChunk = require("../src/models/CodeChunk");
const CodeSymbol = require("../src/models/CodeSymbol");
const CodeRelationship = require("../src/models/CodeRelationship");
const { createOrGetRepository } = require("../src/modules/repositories/repository.service");
const { runAnalysisJob } = require("../src/modules/analysis/analysis.service");

const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const FORBIDDEN_DB_NAMES = new Set(["admin", "local", "config", "bodhi", "prod", "production"]);
const TARGET_REPO_URL = "https://github.com/expressjs/cors";

const validateDisposableTestUri = (rawUri) => {
    if (!rawUri || typeof rawUri !== "string" || !rawUri.trim()) {
        throw new Error("BODHI_TEST_MONGODB_URI is required");
    }

    const parsed = new URL(rawUri.trim());
    if (parsed.protocol !== "mongodb:") {
        throw new Error(`Refusing non-standard protocol "${parsed.protocol}"`);
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!ALLOWED_LOCAL_HOSTS.has(hostname)) {
        throw new Error(`Refusing non-local MongoDB host "${parsed.hostname}"`);
    }

    const dbName = parsed.pathname.replace(/^\/+/, "").split("/")[0];
    if (!dbName || FORBIDDEN_DB_NAMES.has(dbName.toLowerCase()) || !/(test|disposable)/i.test(dbName)) {
        throw new Error(`Refusing non-disposable database name "${dbName}"`);
    }

    return { uri: rawUri.trim(), dbName };
};

describe("Day 2 GitHub ingestion gating & guardrails", () => {
    it("requires explicit BODHI_TEST_GITHUB_LIVE=1 and local disposable MongoDB URI", () => {
        const res = validateDisposableTestUri("mongodb://127.0.0.1:27019/bodhi_disposable_test");
        assert.equal(res.dbName, "bodhi_disposable_test");
        assert.throws(() => validateDisposableTestUri("mongodb://127.0.0.1:27019/bodhi"), /non-disposable/i);
    });
});

const rawTestUri = process.env.BODHI_TEST_MONGODB_URI;
const liveEnabled = process.env.BODHI_TEST_GITHUB_LIVE === "1" && Boolean(rawTestUri && rawTestUri.trim());

describe("Day 2 Live GitHub + MongoDB Ingestion Validation (expressjs/cors)", { skip: !liveEnabled }, () => {
    let validated;
    const httpCalls = [];
    let reqInterceptorId = null;
    let resInterceptorId = null;
    let errInterceptorId = null;

    before(async () => {
        validated = resolveIsolatedDisposableUri(rawTestUri, "gh_ingest");
        await mongoose.connect(validated.uri, {
            serverSelectionTimeoutMS: 5000,
            socketTimeoutMS: 20000
        });
        assert.equal(mongoose.connection.db.databaseName, validated.dbName);
        await mongoose.connection.db.dropDatabase();
        await ensureSnapshotIndexes();

        reqInterceptorId = githubClient.interceptors.request.use((config) => {
            config.metadata = { startTime: Date.now() };
            return config;
        });

        resInterceptorId = githubClient.interceptors.response.use(
            (response) => {
                httpCalls.push({
                    method: String(response.config?.method || "get").toUpperCase(),
                    url: response.config?.url || "",
                    status: response.status,
                    durationMs: Date.now() - (response.config?.metadata?.startTime || Date.now()),
                    rateLimitRemaining: response.headers?.["x-ratelimit-remaining"] ?? null,
                    rateLimitLimit: response.headers?.["x-ratelimit-limit"] ?? null
                });
                return response;
            },
            (error) => {
                httpCalls.push({
                    method: String(error.config?.method || "get").toUpperCase(),
                    url: error.config?.url || "",
                    status: error.response?.status ?? error.code ?? "ERROR",
                    durationMs: Date.now() - (error.config?.metadata?.startTime || Date.now()),
                    rateLimitRemaining: error.response?.headers?.["x-ratelimit-remaining"] ?? null,
                    rateLimitLimit: error.response?.headers?.["x-ratelimit-limit"] ?? null
                });
                return Promise.reject(error);
            }
        );
        errInterceptorId = resInterceptorId;
    });

    after(async () => {
        if (reqInterceptorId !== null) githubClient.interceptors.request.eject(reqInterceptorId);
        if (errInterceptorId !== null) githubClient.interceptors.response.eject(errInterceptorId);

        const total = httpCalls.length;
        const avgMs = total > 0
            ? Math.round(httpCalls.reduce((sum, c) => sum + c.durationMs, 0) / total)
            : 0;
        const lastWithRate = [...httpCalls].reverse().find((c) => c.rateLimitRemaining !== null);
        console.log(
            `# [DAY2_GITHUB_HTTP_METRICS] ${JSON.stringify({
                totalRequests: total,
                avgDurationMs: avgMs,
                statuses: httpCalls.reduce((acc, c) => {
                    acc[c.status] = (acc[c.status] || 0) + 1;
                    return acc;
                }, {}),
                rateLimitRemaining: lastWithRate?.rateLimitRemaining ?? null,
                rateLimitLimit: lastWithRate?.rateLimitLimit ?? null,
                sampleEndpoints: [...new Set(httpCalls.map((c) => `${c.method} ${c.url.split("?")[0]}`))].slice(0, 8)
            })}`
        );

        if (mongoose.connection.readyState === 1 && validated) {
            assert.equal(mongoose.connection.db.databaseName, validated.dbName);
            await mongoose.connection.db.dropDatabase();
            await mongoose.disconnect();
        }
    });

    beforeEach(async () => {
        const collections = await mongoose.connection.db.listCollections().toArray();
        for (const col of collections) {
            await mongoose.connection.db.collection(col.name).deleteMany({});
        }
    });

    it("ingests real repository v1, persists files/symbols/relationships/chunks, then runs incremental v2 and failed v3 rollback", async () => {
        const created = await createOrGetRepository(TARGET_REPO_URL);
        assert.equal(created.created, true);
        const repoId = created.repository._id;

        // --- v1: Full real GitHub ingestion ---
        const callsBeforeV1 = httpCalls.length;
        const jobV1 = await AnalysisJob.create({
            repositoryId: repoId,
            status: "queued",
            progress: 0,
            currentStage: "queued",
            attempts: 0,
            maxAttempts: 2
        });

        await runAnalysisJob({ jobId: jobV1._id.toString(), repositoryId: repoId.toString() });
        const v1Calls = httpCalls.slice(callsBeforeV1);
        const v1ContentCalls = v1Calls.filter((c) => c.url.includes("/contents/"));

        const repoAfterV1 = await Repository.findById(repoId).lean();
        const jobAfterV1 = await AnalysisJob.findById(jobV1._id).lean();
        assert.equal(repoAfterV1.activeIndexVersion, 1);
        assert.equal(repoAfterV1.indexingStatus, "completed");
        assert.equal(repoAfterV1.treeTruncated, false);
        assert.ok(repoAfterV1.indexedCommitSha);
        assert.equal(jobAfterV1.status, "completed");
        assert.equal(jobAfterV1.progress, 100);
        assert.ok(repoAfterV1.technologyStack.languages.includes("JavaScript"));
        assert.ok(repoAfterV1.entryPoints.length >= 1);

        const filesV1 = await RepositoryFile.find({ repositoryId: repoId, indexVersion: 1 }).lean();
        const chunksV1 = await CodeChunk.find({ repositoryId: repoId, indexVersion: 1 }).lean();
        const symbolsV1 = await CodeSymbol.find({ repositoryId: repoId, indexVersion: 1 }).lean();
        const relsV1 = await CodeRelationship.find({ repositoryId: repoId, indexVersion: 1 }).lean();

        assert.ok(filesV1.length >= 5, `Expected >= 5 files, got ${filesV1.length}`);
        assert.ok(chunksV1.length >= 5, `Expected >= 5 chunks, got ${chunksV1.length}`);
        assert.ok(symbolsV1.length >= 1, `Expected >= 1 symbols, got ${symbolsV1.length}`);
        assert.ok(relsV1.length >= 1, `Expected >= 1 relationships, got ${relsV1.length}`);
        assert.ok(v1ContentCalls.length >= 3, `Expected >= 3 real /contents/ calls, got ${v1ContentCalls.length}`);
        assert.ok(chunksV1.every((c) => c.embeddingDimension === 128 && c.indexVersion === 1));
        assert.ok(filesV1.some((f) => f.parseStatus === "parsed" && f.chunkCoverage === "full"));

        // --- v2: Incremental re-index after changing 1 file's contentHash ---
        const parsedFile = filesV1.find((f) => f.parseStatus === "parsed" && f.contentHash);
        assert.ok(parsedFile, "Expected at least one parsed file with contentHash");
        await RepositoryFile.updateOne(
            { _id: parsedFile._id },
            { $set: { contentHash: "stale-modified-sha-to-force-refetch" } }
        );

        const callsBeforeV2 = httpCalls.length;
        const jobV2 = await AnalysisJob.create({
            repositoryId: repoId,
            status: "queued",
            progress: 0,
            currentStage: "queued",
            attempts: 0,
            maxAttempts: 2
        });

        await runAnalysisJob({ jobId: jobV2._id.toString(), repositoryId: repoId.toString() });
        const v2Calls = httpCalls.slice(callsBeforeV2);
        const v2ContentCalls = v2Calls.filter((c) => c.url.includes("/contents/"));

        const repoAfterV2 = await Repository.findById(repoId).lean();
        assert.equal(repoAfterV2.activeIndexVersion, 2);
        assert.equal(repoAfterV2.indexingStatus, "completed");
        assert.ok(
            repoAfterV2.indexingReport.reusedUnchangedFiles >= 1,
            `Expected reusedUnchangedFiles >= 1, got ${repoAfterV2.indexingReport.reusedUnchangedFiles}`
        );
        assert.ok(
            v2ContentCalls.length < v1ContentCalls.length,
            `Expected fewer /contents/ calls in v2 (${v2ContentCalls.length}) than v1 (${v1ContentCalls.length})`
        );
        assert.equal(await RepositoryFile.countDocuments({ repositoryId: repoId, indexVersion: 1 }), 0);
        assert.equal(await CodeChunk.countDocuments({ repositoryId: repoId, indexVersion: 1 }), 0);
        assert.ok((await RepositoryFile.countDocuments({ repositoryId: repoId, indexVersion: 2 })) >= 5);

        // --- v3: Failed re-index preserves v2 snapshot ---
        const v2FileCountBeforeFail = await RepositoryFile.countDocuments({ repositoryId: repoId, indexVersion: 2 });
        const v2ChunkCountBeforeFail = await CodeChunk.countDocuments({ repositoryId: repoId, indexVersion: 2 });

        const jobV3 = await AnalysisJob.create({
            repositoryId: repoId,
            status: "queued",
            progress: 0,
            currentStage: "queued",
            attempts: 0,
            maxAttempts: 2
        });

        // Abort during v3 execution right after job starts so v3 fails mid-flight
        const abortController = new AbortController();
        const failInterceptor = githubClient.interceptors.request.use((config) => {
            if (String(config.url || "").includes("/git/trees/")) {
                abortController.abort(new Error("Simulated mid-reindex failure for v3"));
            }
            return config;
        });

        try {
            await runAnalysisJob(
                { jobId: jobV3._id.toString(), repositoryId: repoId.toString() },
                { signal: abortController.signal }
            );
        } finally {
            githubClient.interceptors.request.eject(failInterceptor);
        }

        const repoAfterV3Fail = await Repository.findById(repoId).lean();
        const jobAfterV3Fail = await AnalysisJob.findById(jobV3._id).lean();
        assert.equal(repoAfterV3Fail.activeIndexVersion, 2);
        assert.equal(repoAfterV3Fail.indexingStatus, "completed");
        assert.equal(jobAfterV3Fail.status, "cancelled");
        assert.equal(await RepositoryFile.countDocuments({ repositoryId: repoId, indexVersion: 3 }), 0);
        assert.equal(await CodeChunk.countDocuments({ repositoryId: repoId, indexVersion: 3 }), 0);
        assert.equal(await RepositoryFile.countDocuments({ repositoryId: repoId, indexVersion: 2 }), v2FileCountBeforeFail);
        assert.equal(await CodeChunk.countDocuments({ repositoryId: repoId, indexVersion: 2 }), v2ChunkCountBeforeFail);
    });

    it("enforces MAX_REPO_FILES, MAX_FILE_SIZE_BYTES, MAX_PARSE_FILES and concurrent MAX_INDEXED_CONTENT_BYTES on live repo", async () => {
        const created = await createOrGetRepository(TARGET_REPO_URL);
        const repoId = created.repository._id;

        const origLimits = {
            MAX_REPO_FILES: env.MAX_REPO_FILES,
            MAX_FILE_SIZE_BYTES: env.MAX_FILE_SIZE_BYTES,
            MAX_PARSE_FILES: env.MAX_PARSE_FILES,
            MAX_INDEXED_CONTENT_BYTES: env.MAX_INDEXED_CONTENT_BYTES
        };

        env.MAX_REPO_FILES = 12;
        env.MAX_FILE_SIZE_BYTES = 4000;
        env.MAX_PARSE_FILES = 5;
        env.MAX_INDEXED_CONTENT_BYTES = 3500;

        try {
            const job = await AnalysisJob.create({
                repositoryId: repoId,
                status: "queued",
                progress: 0,
                currentStage: "queued",
                attempts: 0,
                maxAttempts: 2
            });

            await runAnalysisJob({ jobId: job._id.toString(), repositoryId: repoId.toString() });

            const repo = await Repository.findById(repoId).lean();
            assert.equal(repo.indexingStatus, "completed");
            assert.ok(repo.indexingReport.filesDiscovered <= 12);
            assert.ok(repo.indexingReport.filesSelected <= 5);
            assert.ok(
                repo.indexingReport.totalIndexedBytes <= 3500,
                `Expected totalIndexedBytes <= 3500, got ${repo.indexingReport.totalIndexedBytes}`
            );
            assert.ok(repo.indexingReport.filesExcludedByLimit >= 1);
            assert.equal(repo.indexingReport.treeTruncated, true);
        } finally {
            env.MAX_REPO_FILES = origLimits.MAX_REPO_FILES;
            env.MAX_FILE_SIZE_BYTES = origLimits.MAX_FILE_SIZE_BYTES;
            env.MAX_PARSE_FILES = origLimits.MAX_PARSE_FILES;
            env.MAX_INDEXED_CONTENT_BYTES = origLimits.MAX_INDEXED_CONTENT_BYTES;
        }
    });
});
