const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");

const {
    parseUnifiedDiff,
    analyzeChangeReview,
    MAX_DIFF_BYTES
} = require("../src/intelligence/diff/changeReviewAnalyzer");
const { buildStaticDependencyGraph } = require("../src/intelligence/graph/staticGraphAnalyzer");
const architectureRoutes = require("../src/modules/architecture/architecture.routes");
const { errorHandler } = require("../src/middleware/errorHandler");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeSymbol = require("../src/models/CodeSymbol");
const CodeRelationship = require("../src/models/CodeRelationship");

const REPO_ID = "64f1a2b3c4d5e6f7a8b9c0d1";

describe("Phase 5: Git Diff Intelligence & Change Review", () => {
    it("parses modified, added, deleted, and renamed files accurately", () => {
        const diff = [
            "diff --git a/src/services/user.service.js b/src/services/user.service.js",
            "--- a/src/services/user.service.js",
            "+++ b/src/services/user.service.js",
            "@@ -10,3 +10,4 @@",
            " function findUser(id) {",
            "-  return null;",
            "+  if (!id) return null;",
            "+  return db.find(id);",
            " }",
            "diff --git a/src/newHelper.js b/src/newHelper.js",
            "new file mode 100644",
            "--- /dev/null",
            "+++ b/src/newHelper.js",
            "@@ -0,0 +1,2 @@",
            "+export const ok = true;",
            "diff --git a/src/old.js b/src/old.js",
            "deleted file mode 100644",
            "--- a/src/old.js",
            "+++ /dev/null",
            "@@ -1,2 +0,0 @@",
            "-export const gone = true;",
            "diff --git a/src/a.js b/src/b.js",
            "similarity index 90%",
            "rename from src/a.js",
            "rename to src/b.js",
            "@@ -1,1 +1,1 @@",
            "-export const x = 1;",
            "+export const x = 2;"
        ].join("\n");

        const parsed = parseUnifiedDiff(diff);
        assert.equal(parsed.length, 4);
        assert.equal(parsed[0].changeType, "modified");
        assert.equal(parsed[0].additions, 2);
        assert.equal(parsed[0].deletions, 1);
        assert.equal(parsed[1].changeType, "added");
        assert.equal(parsed[2].changeType, "deleted");
        assert.equal(parsed[3].changeType, "renamed");
        assert.equal(parsed[3].oldPath, "src/a.js");
        assert.equal(parsed[3].path, "src/b.js");
    });

    it("rejects empty, malformed, and oversized diffs", () => {
        assert.throws(() => parseUnifiedDiff(""), { code: "INVALID_DIFF" });
        assert.throws(() => parseUnifiedDiff("just plain text without headers"), { code: "MALFORMED_DIFF" });
        assert.throws(
            () => parseUnifiedDiff("diff --git a/x.js b/x.js\n" + "a".repeat(MAX_DIFF_BYTES + 10)),
            { code: "DIFF_TOO_LARGE" }
        );
    });

    it("maps changed symbols, Phase 4 impact, evidence-based tests, and architectural risks", () => {
        const graph = buildStaticDependencyGraph({
            repositoryId: REPO_ID,
            indexVersion: 3,
            files: [
                { path: "src/services/user.service.js" },
                { path: "src/controllers/user.controller.js" },
                { path: "src/routes/user.routes.js" },
                { path: "tests/user.service.test.js" },
                { path: "tests/namingOnly.test.js" }
            ],
            relationships: [
                { sourceFilePath: "src/controllers/user.controller.js", targetFilePath: "src/services/user.service.js", relationshipType: "calls", evidence: "Call to findUser at line 12", line: 12 },
                { sourceFilePath: "src/routes/user.routes.js", targetFilePath: "src/controllers/user.controller.js", relationshipType: "mounts_route", evidence: "GET /users -> getUser at line 5", line: 5 },
                { sourceFilePath: "tests/user.service.test.js", targetFilePath: "src/services/user.service.js", relationshipType: "imports", evidence: "cjs_require at line 1", line: 1 }
            ]
        });

        const diff = [
            "diff --git a/src/services/user.service.js b/src/services/user.service.js",
            "--- a/src/services/user.service.js",
            "+++ b/src/services/user.service.js",
            "@@ -10,2 +10,3 @@",
            " export function findUser(id) {",
            "+  if (!id) return null;",
            " }"
        ].join("\n");

        const review = analyzeChangeReview({
            repositoryId: REPO_ID,
            indexVersion: 3,
            rawDiff: diff,
            graph,
            symbols: [
                { filePath: "src/services/user.service.js", name: "findUser", type: "function", startLine: 10, endLine: 14, exported: true },
                { filePath: "src/services/user.service.js", name: "untouchedFn", type: "function", startLine: 30, endLine: 40, exported: false }
            ],
            testPaths: ["tests/user.service.test.js", "tests/namingOnly.test.js"]
        });

        assert.equal(review.analysisType, "static_change_review");
        assert.equal(review.aiAssisted, false);
        assert.equal(review.summary.modifiedCount, 1);
        assert.equal(review.summary.affectedRouteCount, 1);
        assert.equal(review.summary.overallRiskLevel, "medium");

        const cf = review.changedFiles[0];
        assert.deepEqual(cf.changedSymbols.map((s) => s.name), ["findUser"]);
        assert.ok(cf.directDependents.some((d) => d.path === "src/controllers/user.controller.js"));
        assert.ok(cf.transitiveDependents.some((d) => d.path === "src/routes/user.routes.js"));
        assert.ok(review.architecturalRisks.some((r) => r.code === "POTENTIALLY_AFFECTED_ROUTES"));

        const testHit = review.testRecommendations.find((t) => t.path === "tests/user.service.test.js");
        assert.ok(testHit);
        assert.equal(testHit.classification, "dependency_evidence");
        assert.equal(review.testRecommendations.some((t) => t.path === "tests/namingOnly.test.js"), false);
    });

    it("flags DELETED_DEPENDENCY as high risk and handles cycles safely", () => {
        const graph = buildStaticDependencyGraph({
            repositoryId: REPO_ID,
            indexVersion: 1,
            files: [{ path: "src/a.js" }, { path: "src/b.js" }],
            relationships: [
                { sourceFilePath: "src/a.js", targetFilePath: "src/b.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/b.js", targetFilePath: "src/a.js", relationshipType: "imports", line: 1 }
            ]
        });
        const diff = [
            "diff --git a/src/b.js b/src/b.js",
            "deleted file mode 100644",
            "--- a/src/b.js",
            "+++ /dev/null",
            "@@ -1,1 +0,0 @@",
            "-module.exports = {};"
        ].join("\n");

        const review = analyzeChangeReview({ repositoryId: REPO_ID, indexVersion: 1, rawDiff: diff, graph });
        assert.equal(review.summary.overallRiskLevel, "high");
        assert.ok(review.architecturalRisks.some((r) => r.code === "DELETED_DEPENDENCY"));
    });

    it("serves POST /api/v1/repositories/:repositoryId/change-review with validation and snapshot isolation", async () => {
        const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, "readyState");
        const origRepoFindById = Repository.findById;
        const origFileFind = RepositoryFile.find;
        const origSymFind = CodeSymbol.find;
        const origRelFind = CodeRelationship.find;

        Object.defineProperty(mongoose.connection, "readyState", { configurable: true, get: () => 1 });
        Repository.findById = () => ({ lean: async () => ({ _id: REPO_ID, activeIndexVersion: 3 }) });
        RepositoryFile.find = (q) => ({
            select: () => ({
                lean: async () => (q.indexVersion === 3 ? [{ path: "src/core.js", category: "source" }] : [])
            })
        });
        CodeSymbol.find = () => ({ select: () => ({ lean: async () => [{ filePath: "src/core.js", name: "coreFn", type: "function", startLine: 1, endLine: 5, exported: true }] }) });
        CodeRelationship.find = () => ({ select: () => ({ lean: async () => [] }) });

        const app = express();
        app.use(express.json());
        app.use("/api/v1/repositories/:repositoryId", architectureRoutes);
        app.use(errorHandler);

        try {
            const bad = await request(app)
                .post(`/api/v1/repositories/${REPO_ID}/change-review`)
                .send({ diff: "not a diff" });
            assert.equal(bad.status, 400);

            const missingSnap = await request(app)
                .post(`/api/v1/repositories/${REPO_ID}/change-review`)
                .send({
                    version: 99,
                    diff: "diff --git a/src/core.js b/src/core.js\n--- a/src/core.js\n+++ b/src/core.js\n@@ -1,1 +1,1 @@\n-a\n+b"
                });
            assert.equal(missingSnap.status, 404);

            const ok = await request(app)
                .post(`/api/v1/repositories/${REPO_ID}/change-review`)
                .send({
                    version: 3,
                    diff: "diff --git a/src/core.js b/src/core.js\n--- a/src/core.js\n+++ b/src/core.js\n@@ -1,1 +1,1 @@\n-a\n+b"
                });
            assert.equal(ok.status, 200);
            assert.equal(ok.body.success, true);
            assert.equal(ok.body.data.indexVersion, 3);
            assert.deepEqual(ok.body.data.changedFiles[0].changedSymbols.map((s) => s.name), ["coreFn"]);
        } finally {
            if (origReadyState) Object.defineProperty(mongoose.connection, "readyState", origReadyState);
            else delete mongoose.connection.readyState;
            Repository.findById = origRepoFindById;
            RepositoryFile.find = origFileFind;
            CodeSymbol.find = origSymFind;
            CodeRelationship.find = origRelFind;
        }
    });
});
