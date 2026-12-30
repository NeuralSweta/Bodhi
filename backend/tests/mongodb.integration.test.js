const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resolveIsolatedDisposableUri } = require("./helpers/disposableMongo");
const mongoose = require("mongoose");

// Ensure this integration suite never loads backend/.env or uses MONGODB_URI, even indirectly.
process.env.BODHI_DISABLE_DOTENV = "1";
delete process.env.MONGODB_URI;

const { ensureSnapshotIndexes } = require("../src/config/db");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeChunk = require("../src/models/CodeChunk");
const CodeSymbol = require("../src/models/CodeSymbol");
const CodeRelationship = require("../src/models/CodeRelationship");
const { cleanupSnapshotVersion } = require("../src/modules/analysis/analysis.service");

const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const FORBIDDEN_DB_NAMES = new Set(["admin", "local", "config", "bodhi", "prod", "production"]);

/**
 * Validates that BODHI_TEST_MONGODB_URI points strictly to a local, disposable test database.
 * Never reads backend/.env or falls back to MONGODB_URI.
 */
const validateDisposableTestUri = (rawUri) => {
    if (!rawUri || typeof rawUri !== "string" || !rawUri.trim()) {
        throw new Error("BODHI_TEST_MONGODB_URI is required");
    }

    let parsed;
    try {
        parsed = new URL(rawUri.trim());
    } catch {
        throw new Error("BODHI_TEST_MONGODB_URI must be a valid MongoDB URI");
    }

    if (parsed.protocol !== "mongodb:") {
        throw new Error(`Refusing non-standard protocol "${parsed.protocol}"; only local mongodb:// URIs are allowed`);
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!ALLOWED_LOCAL_HOSTS.has(hostname)) {
        throw new Error(`Refusing non-local MongoDB host "${parsed.hostname}"`);
    }

    const dbName = parsed.pathname.replace(/^\/+/, "").split("/")[0];
    if (!dbName) {
        throw new Error("BODHI_TEST_MONGODB_URI must specify an explicit disposable database name");
    }

    const lowerDb = dbName.toLowerCase();
    if (FORBIDDEN_DB_NAMES.has(lowerDb) || !/(test|disposable)/i.test(lowerDb)) {
        throw new Error(`Refusing non-disposable database name "${dbName}" (must include "test" or "disposable")`);
    }

    return { uri: rawUri.trim(), dbName };
};

describe("Disposable MongoDB URI guardrails", () => {
    it("accepts local disposable mongodb:// URIs", () => {
        const res = validateDisposableTestUri("mongodb://127.0.0.1:27019/bodhi_disposable_test");
        assert.equal(res.dbName, "bodhi_disposable_test");
    });

    it("rejects SRV, remote hosts, missing db names, and non-disposable db names", () => {
        assert.throws(() => validateDisposableTestUri("mongodb+srv://cluster.example.net/bodhi_test"), /protocol/i);
        assert.throws(() => validateDisposableTestUri("mongodb://192.168.1.10:27017/bodhi_test"), /non-local/i);
        assert.throws(() => validateDisposableTestUri("mongodb://127.0.0.1:27017/"), /database name/i);
        assert.throws(() => validateDisposableTestUri("mongodb://127.0.0.1:27017/bodhi"), /non-disposable/i);
        assert.throws(() => validateDisposableTestUri("mongodb://127.0.0.1:27017/admin"), /non-disposable/i);
    });
});

const rawTestUri = process.env.BODHI_TEST_MONGODB_URI;
const hasTestUri = Boolean(rawTestUri && rawTestUri.trim());

describe("MongoDB live integration (disposable Docker MongoDB)", { skip: !hasTestUri }, () => {
    let validated;

    before(async () => {
        validated = resolveIsolatedDisposableUri(rawTestUri, "mongo_int");
        await mongoose.connect(validated.uri, {
            serverSelectionTimeoutMS: 5000,
            socketTimeoutMS: 15000
        });
        assert.equal(mongoose.connection.db.databaseName, validated.dbName);
        await mongoose.connection.db.dropDatabase();
    });

    after(async () => {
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

    it("migrates legacy non-versioned unique indexes idempotently and preserves legacy unversioned documents", async () => {
        const db = mongoose.connection.db;
        const repoId = new mongoose.Types.ObjectId();
        const fileId = new mongoose.Types.ObjectId();

        // Seed raw pre-versioning Repository (activeIndexVersion: null) and child docs without indexVersion
        await db.collection("repositories").insertOne({
            _id: repoId,
            owner: "legacy-org",
            name: "legacy-repo",
            fullName: "legacy-org/legacy-repo",
            githubRepoId: 100001,
            repoUrl: "https://github.com/legacy-org/legacy-repo",
            defaultBranch: "main",
            activeIndexVersion: null,
            indexingStatus: "completed"
        });

        await db.collection("repository_files").insertOne({
            _id: fileId,
            repositoryId: repoId,
            path: "src/index.js",
            name: "index.js",
            extension: ".js",
            language: "JavaScript",
            category: "source",
            parseStatus: "parsed"
        });

        await db.collection("code_chunks").insertOne({
            repositoryId: repoId,
            fileId,
            filePath: "src/index.js",
            chunkIndex: 0,
            chunkHash: "legacy-hash-0",
            startLine: 1,
            endLine: 10,
            content: "console.log('legacy');"
        });

        // Create legacy non-versioned unique indexes
        await db.collection("repository_files").createIndex(
            { repositoryId: 1, path: 1 },
            { unique: true, name: "repositoryId_1_path_1" }
        );
        await db.collection("code_chunks").createIndex(
            { repositoryId: 1, fileId: 1, chunkIndex: 1 },
            { unique: true, name: "repositoryId_1_fileId_1_chunkIndex_1" }
        );

        // Run migration twice to verify idempotency
        await ensureSnapshotIndexes();
        await ensureSnapshotIndexes();

        const fileIndexes = await db.collection("repository_files").indexes();
        const chunkIndexes = await db.collection("code_chunks").indexes();

        assert.equal(fileIndexes.some((idx) => idx.name === "repositoryId_1_path_1"), false);
        assert.equal(chunkIndexes.some((idx) => idx.name === "repositoryId_1_fileId_1_chunkIndex_1"), false);

        assert.equal(
            fileIndexes.some((idx) => idx.unique && idx.key.repositoryId === 1 && idx.key.indexVersion === 1 && idx.key.path === 1),
            true
        );
        assert.equal(
            chunkIndexes.some(
                (idx) =>
                    idx.unique &&
                    idx.key.repositoryId === 1 &&
                    idx.key.indexVersion === 1 &&
                    idx.key.fileId === 1 &&
                    idx.key.chunkIndex === 1
            ),
            true
        );

        // Legacy unversioned documents remain readable via RepositoryFile.find({ repositoryId })
        const legacyDocs = await RepositoryFile.find({ repositoryId: repoId }).lean();
        assert.equal(legacyDocs.length, 1);
        assert.equal(legacyDocs[0].path, "src/index.js");
    });

    it("enforces version-scoped uniqueness (E11000) across RepositoryFile and CodeChunk", async () => {
        await ensureSnapshotIndexes();
        const repoId = new mongoose.Types.ObjectId();

        const fileV1 = await RepositoryFile.create({
            repositoryId: repoId,
            indexVersion: 1,
            path: "src/app.js",
            name: "app.js"
        });
        const fileV2 = await RepositoryFile.create({
            repositoryId: repoId,
            indexVersion: 2,
            path: "src/app.js",
            name: "app.js"
        });
        assert.ok(fileV1._id);
        assert.ok(fileV2._id);

        await assert.rejects(
            () =>
                RepositoryFile.create({
                    repositoryId: repoId,
                    indexVersion: 2,
                    path: "src/app.js",
                    name: "app.js"
                }),
            (err) => err && err.code === 11000
        );

        const sharedFileId = new mongoose.Types.ObjectId();
        await CodeChunk.create({
            repositoryId: repoId,
            indexVersion: 1,
            fileId: sharedFileId,
            filePath: "src/app.js",
            chunkIndex: 0,
            chunkHash: "h1",
            startLine: 1,
            endLine: 5,
            content: "const v = 1;"
        });
        await CodeChunk.create({
            repositoryId: repoId,
            indexVersion: 2,
            fileId: sharedFileId,
            filePath: "src/app.js",
            chunkIndex: 0,
            chunkHash: "h2",
            startLine: 1,
            endLine: 5,
            content: "const v = 2;"
        });

        await assert.rejects(
            () =>
                CodeChunk.create({
                    repositoryId: repoId,
                    indexVersion: 2,
                    fileId: sharedFileId,
                    filePath: "src/app.js",
                    chunkIndex: 0,
                    chunkHash: "h2-dup",
                    startLine: 1,
                    endLine: 5,
                    content: "const v = 2;"
                }),
            (err) => err && err.code === 11000
        );
    });

    it("supports snapshot rollback without losing active v1 and cleans superseded versions after v2 activation", async () => {
        await ensureSnapshotIndexes();
        const repo = await Repository.create({
            owner: "bodhi",
            name: "snap-test",
            fullName: "bodhi/snap-test",
            githubRepoId: 200002,
            repoUrl: "https://github.com/bodhi/snap-test",
            activeIndexVersion: 1,
            indexingStatus: "completed"
        });

        const fileV1 = await RepositoryFile.create({
            repositoryId: repo._id,
            indexVersion: 1,
            path: "src/server.js",
            name: "server.js"
        });
        await CodeSymbol.create({
            repositoryId: repo._id,
            indexVersion: 1,
            fileId: fileV1._id,
            filePath: "src/server.js",
            name: "startServer",
            type: "function",
            language: "JavaScript",
            startLine: 1,
            endLine: 10
        });
        await CodeRelationship.create({
            repositoryId: repo._id,
            indexVersion: 1,
            sourceFileId: fileV1._id,
            sourceFilePath: "src/server.js",
            targetModule: "express",
            relationshipType: "imports"
        });
        await CodeChunk.create({
            repositoryId: repo._id,
            indexVersion: 1,
            fileId: fileV1._id,
            filePath: "src/server.js",
            chunkIndex: 0,
            chunkHash: "v1-c0",
            startLine: 1,
            endLine: 10,
            content: "function startServer() {}"
        });

        // Create partial v2 snapshot and roll it back
        const fileV2 = await RepositoryFile.create({
            repositoryId: repo._id,
            indexVersion: 2,
            path: "src/server.js",
            name: "server.js"
        });
        await CodeChunk.create({
            repositoryId: repo._id,
            indexVersion: 2,
            fileId: fileV2._id,
            filePath: "src/server.js",
            chunkIndex: 0,
            chunkHash: "v2-c0",
            startLine: 1,
            endLine: 10,
            content: "function startServerV2() {}"
        });

        await cleanupSnapshotVersion(repo._id, 2);

        assert.equal(await RepositoryFile.countDocuments({ repositoryId: repo._id, indexVersion: 2 }), 0);
        assert.equal(await CodeChunk.countDocuments({ repositoryId: repo._id, indexVersion: 2 }), 0);
        assert.equal(await RepositoryFile.countDocuments({ repositoryId: repo._id, indexVersion: 1 }), 1);
        assert.equal(await CodeChunk.countDocuments({ repositoryId: repo._id, indexVersion: 1 }), 1);

        // Now complete v2 and clean superseded snapshots
        const fileV2Final = await RepositoryFile.create({
            repositoryId: repo._id,
            indexVersion: 2,
            path: "src/server.js",
            name: "server.js"
        });
        await CodeChunk.create({
            repositoryId: repo._id,
            indexVersion: 2,
            fileId: fileV2Final._id,
            filePath: "src/server.js",
            chunkIndex: 0,
            chunkHash: "v2-c0-final",
            startLine: 1,
            endLine: 12,
            content: "function startServerV2() { return true; }"
        });

        await Repository.updateOne({ _id: repo._id }, { $set: { activeIndexVersion: 2, indexingStatus: "completed" } });
        await Promise.all([
            RepositoryFile.deleteMany({ repositoryId: repo._id, indexVersion: { $ne: 2 } }),
            CodeSymbol.deleteMany({ repositoryId: repo._id, indexVersion: { $ne: 2 } }),
            CodeRelationship.deleteMany({ repositoryId: repo._id, indexVersion: { $ne: 2 } }),
            CodeChunk.deleteMany({ repositoryId: repo._id, indexVersion: { $ne: 2 } })
        ]);

        assert.equal(await RepositoryFile.countDocuments({ repositoryId: repo._id, indexVersion: 1 }), 0);
        assert.equal(await CodeChunk.countDocuments({ repositoryId: repo._id, indexVersion: 1 }), 0);
        assert.equal(await CodeSymbol.countDocuments({ repositoryId: repo._id, indexVersion: 1 }), 0);
        assert.equal(await CodeRelationship.countDocuments({ repositoryId: repo._id, indexVersion: 1 }), 0);
        assert.equal(await RepositoryFile.countDocuments({ repositoryId: repo._id, indexVersion: 2 }), 1);
        assert.equal(await CodeChunk.countDocuments({ repositoryId: repo._id, indexVersion: 2 }), 1);
    });

    it("builds and queries real $text indexes on CodeChunk and CodeSymbol", async () => {
        await ensureSnapshotIndexes();
        await CodeSymbol.syncIndexes();

        const repoId = new mongoose.Types.ObjectId();
        const fileId = new mongoose.Types.ObjectId();

        await CodeChunk.create({
            repositoryId: repoId,
            indexVersion: 1,
            fileId,
            filePath: "src/auth/jwtVerifier.js",
            chunkIndex: 0,
            chunkHash: "jwt-1",
            startLine: 1,
            endLine: 20,
            symbolName: "verifyJwtToken",
            content: "export function verifyJwtToken(token) { return decode(token); }",
            summary: "Verifies JSON Web Tokens for authenticated endpoints"
        });

        await CodeSymbol.create({
            repositoryId: repoId,
            indexVersion: 1,
            fileId,
            filePath: "src/auth/jwtVerifier.js",
            name: "verifyJwtToken",
            type: "function",
            language: "JavaScript",
            signature: "verifyJwtToken(token)",
            startLine: 1,
            endLine: 20
        });

        const chunkHits = await CodeChunk.find(
            { repositoryId: repoId, indexVersion: 1, $text: { $search: "verifyJwtToken" } },
            { score: { $meta: "textScore" } }
        )
            .sort({ score: { $meta: "textScore" } })
            .lean();

        const symbolHits = await CodeSymbol.find({
            repositoryId: repoId,
            indexVersion: 1,
            $text: { $search: "verifyJwtToken" }
        }).lean();

        assert.equal(chunkHits.length, 1);
        assert.equal(chunkHits[0].symbolName, "verifyJwtToken");
        assert.equal(symbolHits.length, 1);
        assert.equal(symbolHits[0].name, "verifyJwtToken");
    });

    it("surfaces index synchronization failures instead of swallowing them silently", async () => {
        const db = mongoose.connection.db;
        const repoId = new mongoose.Types.ObjectId();

        // Drop unique index if present, insert conflicting duplicate docs, then verify ensureSnapshotIndexes rejects
        const col = db.collection("repository_files");
        await col.dropIndexes().catch(() => {});
        await col.insertMany([
            { repositoryId: repoId, indexVersion: 1, path: "src/dup.js", name: "dup.js" },
            { repositoryId: repoId, indexVersion: 1, path: "src/dup.js", name: "dup.js" }
        ]);

        await assert.rejects(() => ensureSnapshotIndexes());
    });
});
