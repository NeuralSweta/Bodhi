const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");

const {
    DEFAULT_THRESHOLDS,
    isCrossLayerViolation,
    analyzeRepositoryHealth
} = require("../src/intelligence/health/repositoryHealthAnalyzer");
const { buildStaticDependencyGraph } = require("../src/intelligence/graph/staticGraphAnalyzer");
const architectureRoutes = require("../src/modules/architecture/architecture.routes");
const { errorHandler } = require("../src/middleware/errorHandler");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeRelationship = require("../src/models/CodeRelationship");

const REPO_ID = "64f1a2b3c4d5e6f7a8b9c0d1";

describe("Phase 6: Repository Quality Intelligence & Architectural Health", () => {
    it("detects import cycles, cross-layer violations, high fan-in, isolated modules, and hotspots without arbitrary scores", () => {
        const graph = buildStaticDependencyGraph({
            repositoryId: REPO_ID,
            indexVersion: 3,
            files: [
                { path: "src/models/User.js", category: "source" },
                { path: "src/services/user.service.js", category: "source" },
                { path: "src/controllers/user.controller.js", category: "source" },
                { path: "src/routes/user.routes.js", category: "source" },
                { path: "src/utils/core.js", category: "source" },
                { path: "src/utils/c1.js", category: "source" },
                { path: "src/utils/c2.js", category: "source" },
                { path: "src/utils/c3.js", category: "source" },
                { path: "src/utils/c4.js", category: "source" },
                { path: "src/utils/c5.js", category: "source" },
                { path: "src/utils/isolated.js", category: "source" },
                { path: "src/cycle/a.js", category: "source" },
                { path: "src/cycle/b.js", category: "source" }
            ],
            relationships: [
                // Import cycle
                { sourceFilePath: "src/cycle/a.js", targetFilePath: "src/cycle/b.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/cycle/b.js", targetFilePath: "src/cycle/a.js", relationshipType: "imports", line: 1 },
                // Cross-layer violation: model -> service
                { sourceFilePath: "src/models/User.js", targetFilePath: "src/services/user.service.js", relationshipType: "imports", line: 2 },
                // High fan-in utility (5 unique dependents)
                { sourceFilePath: "src/utils/c1.js", targetFilePath: "src/utils/core.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/utils/c2.js", targetFilePath: "src/utils/core.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/utils/c3.js", targetFilePath: "src/utils/core.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/utils/c4.js", targetFilePath: "src/utils/core.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/utils/c5.js", targetFilePath: "src/utils/core.js", relationshipType: "imports", line: 1 }
            ]
        });

        const health = analyzeRepositoryHealth({
            repositoryId: REPO_ID,
            indexVersion: 3,
            graph,
            files: graph.nodes.map((n) => ({ path: n.path, category: "source", lineCount: n.path.endsWith("core.js") ? 600 : 50 }))
        });

        assert.equal(health.analysisType, "static_architectural_health");
        assert.equal(health.scoreProvided, false);
        assert.equal(health.metrics.importCycleCount, 1);
        assert.equal(health.metrics.crossLayerViolationCount, 1);
        assert.equal(health.metrics.maxFanIn, 5);
        assert.ok(health.metrics.isolatedSourceModuleCount >= 1);

        assert.ok(health.findings.some((f) => f.type === "DEPENDENCY_CYCLE" && f.category === "measured_fact"));
        assert.ok(health.findings.some((f) => f.type === "CROSS_LAYER_DEPENDENCY" && f.category === "heuristic_warning"));
        assert.ok(health.findings.some((f) => f.type === "HIGH_FAN_IN" && f.file === "src/utils/core.js"));
        assert.ok(health.findings.some((f) => f.type === "LARGE_FILE" && f.file === "src/utils/core.js"));
        assert.ok(health.findings.some((f) => f.type === "ISOLATED_MODULE" && f.file === "src/utils/isolated.js"));
        assert.ok(health.hotspots.some((h) => h.path === "src/utils/core.js"));
        assert.ok(health.recommendations.some((r) => r.findingType === "DEPENDENCY_CYCLE"));
        assert.equal(isCrossLayerViolation("model", "controller"), true);
        assert.equal(isCrossLayerViolation("controller", "service"), false);
        assert.equal(health.thresholds.highFanIn, DEFAULT_THRESHOLDS.highFanIn);
    });

    it("handles empty repositories gracefully without fabricating findings", () => {
        const emptyGraph = buildStaticDependencyGraph({ repositoryId: REPO_ID, indexVersion: 1, files: [], relationships: [] });
        const health = analyzeRepositoryHealth({ repositoryId: REPO_ID, indexVersion: 1, graph: emptyGraph, files: [] });
        assert.equal(health.metrics.nodeCount, 0);
        assert.equal(health.metrics.findingCount, 0);
        assert.equal(health.hotspots.length, 0);
        assert.equal(health.recommendations.length, 0);
    });

    it("serves GET /api/v1/repositories/:repositoryId/health with validation and snapshot isolation", async () => {
        const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, "readyState");
        const origRepoFindById = Repository.findById;
        const origFileFind = RepositoryFile.find;
        const origRelFind = CodeRelationship.find;

        Object.defineProperty(mongoose.connection, "readyState", { configurable: true, get: () => 1 });
        Repository.findById = () => ({ lean: async () => ({ _id: REPO_ID, activeIndexVersion: 3 }) });
        RepositoryFile.find = (q) => ({
            select: () => ({
                lean: async () => (q.indexVersion === 3 ? [{ path: "src/app.js", category: "source", lineCount: 40 }] : [])
            })
        });
        CodeRelationship.find = () => ({ select: () => ({ lean: async () => [] }) });

        const app = express();
        app.use("/api/v1/repositories/:repositoryId", architectureRoutes);
        app.use(errorHandler);

        try {
            const bad = await request(app).get(`/api/v1/repositories/${REPO_ID}/health?version=0`);
            assert.equal(bad.status, 400);

            const missing = await request(app).get(`/api/v1/repositories/${REPO_ID}/health?version=99`);
            assert.equal(missing.status, 404);

            const ok = await request(app).get(`/api/v1/repositories/${REPO_ID}/health?version=3`);
            assert.equal(ok.status, 200);
            assert.equal(ok.body.success, true);
            assert.equal(ok.body.data.analysisType, "static_architectural_health");
            assert.equal(ok.body.data.scoreProvided, false);
            assert.equal(ok.body.data.indexVersion, 3);
        } finally {
            if (origReadyState) Object.defineProperty(mongoose.connection, "readyState", origReadyState);
            else delete mongoose.connection.readyState;
            Repository.findById = origRepoFindById;
            RepositoryFile.find = origFileFind;
            CodeRelationship.find = origRelFind;
        }
    });
});
