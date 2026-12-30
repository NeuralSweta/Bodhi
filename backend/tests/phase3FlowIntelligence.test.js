const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");

const {
    classifyLayer,
    extractRoutesFromChunks,
    analyzeStaticRequestFlows
} = require("../src/intelligence/graph/staticFlowAnalyzer");
const architectureRoutes = require("../src/modules/architecture/architecture.routes");
const { errorHandler } = require("../src/middleware/errorHandler");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeSymbol = require("../src/models/CodeSymbol");
const CodeRelationship = require("../src/models/CodeRelationship");
const CodeChunk = require("../src/models/CodeChunk");

const REPO_ID = "64f1a2b3c4d5e6f7a8b9c0d1";

describe("Phase 3: Static Request Flow Intelligence", () => {
    it("traces Route -> Controller -> Service -> Model with exact evidence and line numbers", () => {
        const result = analyzeStaticRequestFlows({
            repositoryId: REPO_ID,
            indexVersion: 2,
            files: [
                { path: "src/routes/user.routes.js" },
                { path: "src/controllers/user.controller.js" },
                { path: "src/services/user.service.js" },
                { path: "src/models/User.js" },
                { path: "src/utils/unrelated.js" }
            ],
            symbols: [
                { _id: "s1", filePath: "src/controllers/user.controller.js", name: "getUser", type: "function", startLine: 10, exported: true },
                { _id: "s2", filePath: "src/services/user.service.js", name: "findUser", type: "function", startLine: 5, exported: true },
                { _id: "s3", filePath: "src/models/User.js", name: "findById", type: "method", startLine: 3, exported: true }
            ],
            relationships: [
                { sourceFilePath: "src/routes/user.routes.js", targetFilePath: "src/controllers/user.controller.js", relationshipType: "imports", isExternal: false, line: 2 },
                { sourceFilePath: "src/routes/user.routes.js", targetFilePath: "src/controllers/user.controller.js", targetModule: "GET /users/:id -> userController.getUser", relationshipType: "mounts_route", isExternal: false, evidence: "GET /users/:id -> userController.getUser at line 8", line: 8, confidence: 0.9 },
                { sourceFilePath: "src/controllers/user.controller.js", targetFilePath: "src/services/user.service.js", targetModule: "findUser", targetSymbolId: "s2", relationshipType: "calls", isExternal: false, evidence: "Call to userService.findUser at line 12", line: 12, confidence: 0.85 },
                { sourceFilePath: "src/services/user.service.js", targetFilePath: "src/models/User.js", targetModule: "findById", targetSymbolId: "s3", relationshipType: "calls", isExternal: false, evidence: "Call to User.findById at line 7", line: 7, confidence: 0.85 },
                // Unrelated import only
                { sourceFilePath: "src/controllers/user.controller.js", targetFilePath: "src/utils/unrelated.js", relationshipType: "imports", isExternal: false, line: 3 }
            ]
        });

        assert.equal(result.analysisType, "static_potential_flow");
        assert.equal(result.summary.totalRoutes, 1);
        assert.equal(result.summary.completeToModel, 1);

        const flow = result.flows[0];
        assert.equal(flow.status, "complete_to_model");
        const nodePaths = flow.nodes.map((n) => n.filePath);
        assert.ok(nodePaths.includes("src/routes/user.routes.js"));
        assert.ok(nodePaths.includes("src/controllers/user.controller.js"));
        assert.ok(nodePaths.includes("src/services/user.service.js"));
        assert.ok(nodePaths.includes("src/models/User.js"));
        assert.ok(!nodePaths.includes("src/utils/unrelated.js"));

        const modelEdge = flow.edges.find((e) => e.target === "file:src/models/User.js");
        assert.equal(modelEdge.relationshipType, "uses_model");
        assert.equal(modelEdge.evidenceFile, "src/services/user.service.js");
        assert.equal(modelEdge.evidenceLine, 7);
        assert.equal(modelEdge.classification, "confirmed_static_relationship");
    });

    it("supports direct controller-to-model calls without fabricating a service node", () => {
        const result = analyzeStaticRequestFlows({
            repositoryId: REPO_ID,
            indexVersion: 1,
            files: [
                { path: "routes/itemRoutes.js" },
                { path: "controllers/itemController.js" },
                { path: "models/Item.js" }
            ],
            symbols: [
                { _id: "c1", filePath: "controllers/itemController.js", name: "listItems", type: "function", startLine: 4, exported: true },
                { _id: "m1", filePath: "models/Item.js", name: "Item", type: "class", startLine: 1, exported: true }
            ],
            relationships: [
                { sourceFilePath: "routes/itemRoutes.js", targetFilePath: "controllers/itemController.js", relationshipType: "imports", isExternal: false, line: 1 },
                { sourceFilePath: "routes/itemRoutes.js", targetFilePath: "controllers/itemController.js", targetModule: "GET /items -> listItems", relationshipType: "mounts_route", isExternal: false, line: 4 },
                { sourceFilePath: "controllers/itemController.js", targetFilePath: "models/Item.js", targetModule: "Item", targetSymbolId: "m1", relationshipType: "uses_model", isExternal: false, evidence: "Item.find() at line 6", line: 6 }
            ]
        });

        const flow = result.flows[0];
        assert.equal(flow.status, "complete_to_model");
        assert.equal(flow.nodes.length, 3);
        assert.ok(flow.nodes.every((n) => n.layer !== "service"));
    });

    it("flags unresolved handlers, ambiguous duplicate names, and import-only edges honestly", () => {
        const result = analyzeStaticRequestFlows({
            repositoryId: REPO_ID,
            indexVersion: 1,
            files: [
                { path: "src/routes/mixed.routes.js" },
                { path: "src/controllers/a.controller.js" },
                { path: "src/controllers/b.controller.js" },
                { path: "src/services/unused.service.js" }
            ],
            symbols: [
                { _id: "a1", filePath: "src/controllers/a.controller.js", name: "handle", type: "function", startLine: 1, exported: true },
                { _id: "b1", filePath: "src/controllers/b.controller.js", name: "handle", type: "function", startLine: 1, exported: true }
            ],
            relationships: [
                { sourceFilePath: "src/routes/mixed.routes.js", targetFilePath: "src/controllers/a.controller.js", relationshipType: "imports", isExternal: false, line: 1 },
                { sourceFilePath: "src/routes/mixed.routes.js", targetFilePath: "src/controllers/b.controller.js", relationshipType: "imports", isExternal: false, line: 2 },
                { sourceFilePath: "src/controllers/a.controller.js", targetFilePath: "src/services/unused.service.js", relationshipType: "imports", isExternal: false, line: 3 },
                { sourceFilePath: "src/routes/mixed.routes.js", targetModule: "GET /missing -> nonExistentHandler", relationshipType: "mounts_route", isExternal: false, line: 5 },
                { sourceFilePath: "src/routes/mixed.routes.js", targetModule: "POST /ambig -> handle", relationshipType: "mounts_route", isExternal: false, line: 6 }
            ]
        });

        assert.equal(result.summary.unresolvedHandlers, 1);
        assert.equal(result.summary.ambiguousHandlers, 1);

        const missingFlow = result.flows.find((f) => f.routePath === "/missing");
        assert.equal(missingFlow.status, "unresolved_handler");
        assert.equal(missingFlow.edges[0].classification, "unresolved");
        assert.equal(missingFlow.edges[0].unresolved, true);

        const ambigFlow = result.flows.find((f) => f.routePath === "/ambig");
        assert.equal(ambigFlow.status, "ambiguous_handler");
        assert.equal(ambigFlow.ambiguousSegments[0].candidates.length, 2);
        assert.ok(ambigFlow.edges.every((e) => e.classification === "possible_static_relationship"));
    });

    it("extracts Express routes from chunk text fallback and ignores unsupported receivers", () => {
        const routes = extractRoutesFromChunks([
            {
                filePath: "backend/src/modules/mentor/mentor.routes.js",
                startLine: 10,
                text: `router.post("/ask", validateRequest(schema), mentorController.ask);\nclient.get("/not-a-route", handler);`
            }
        ]);
        assert.equal(routes.length, 1);
        assert.equal(routes[0].method, "POST");
        assert.equal(routes[0].routePath, "/ask");
        assert.equal(routes[0].handlerToken, "mentorController.ask");
        assert.equal(routes[0].line, 10);
        assert.equal(classifyLayer("backend/src/modules/mentor/mentor.routes.js"), "route");
    });

    it("handles partial flows and import-only non-called services without inventing edges", () => {
        const result = analyzeStaticRequestFlows({
            repositoryId: REPO_ID,
            indexVersion: 1,
            files: [
                { path: "src/routes/partial.routes.js" },
                { path: "src/controllers/partial.controller.js" },
                { path: "src/services/importedOnly.service.js" }
            ],
            symbols: [
                { _id: "p1", filePath: "src/controllers/partial.controller.js", name: "ping", type: "function", startLine: 2, exported: true }
            ],
            relationships: [
                { sourceFilePath: "src/routes/partial.routes.js", targetFilePath: "src/controllers/partial.controller.js", relationshipType: "imports", isExternal: false, line: 1 },
                { sourceFilePath: "src/routes/partial.routes.js", targetFilePath: "src/controllers/partial.controller.js", targetModule: "GET /ping -> ping", relationshipType: "mounts_route", isExternal: false, line: 3 },
                // Import only — NO call edge
                { sourceFilePath: "src/controllers/partial.controller.js", targetFilePath: "src/services/importedOnly.service.js", relationshipType: "imports", isExternal: false, line: 1 }
            ]
        });

        assert.equal(result.flows[0].status, "partial_to_controller");
        assert.equal(result.flows[0].nodes.length, 2);
        assert.equal(result.flows[0].edges.length, 1);
    });
});

describe("Phase 3: /flows API Endpoint & Snapshot Isolation", () => {
    it("serves /flows with parameter validation and strict indexVersion scoping", async () => {
        const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, "readyState");
        const origRepoFindById = Repository.findById;
        const origFileFind = RepositoryFile.find;
        const origSymFind = CodeSymbol.find;
        const origRelFind = CodeRelationship.find;
        const origChunkFind = CodeChunk.find;

        Object.defineProperty(mongoose.connection, "readyState", { configurable: true, get: () => 1 });
        Repository.findById = () => ({ lean: async () => ({ _id: REPO_ID, activeIndexVersion: 2 }) });

        const snapFiles = {
            1: [],
            2: [{ path: "src/routes/v2.routes.js" }, { path: "src/controllers/v2.controller.js" }]
        };
        const snapRels = {
            1: [],
            2: [
                { sourceFilePath: "src/routes/v2.routes.js", targetFilePath: "src/controllers/v2.controller.js", relationshipType: "imports", isExternal: false, line: 1 },
                { sourceFilePath: "src/routes/v2.routes.js", targetFilePath: "src/controllers/v2.controller.js", targetModule: "GET /v2 -> listV2", relationshipType: "mounts_route", isExternal: false, line: 4 }
            ]
        };

        RepositoryFile.find = (q) => ({ select: () => ({ lean: async () => snapFiles[q.indexVersion] || [] }) });
        CodeSymbol.find = (q) => ({ select: () => ({ lean: async () => (q.indexVersion === 2 ? [{ _id: "s9", filePath: "src/controllers/v2.controller.js", name: "listV2", type: "function", startLine: 2, exported: true }] : []) }) });
        CodeRelationship.find = (q) => ({ select: () => ({ lean: async () => snapRels[q.indexVersion] || [] }) });
        CodeChunk.find = () => ({ select: () => ({ lean: async () => [] }) });

        const app = express();
        app.use("/api/v1/repositories/:repositoryId", architectureRoutes);
        app.use(errorHandler);

        try {
            const badVer = await request(app).get(`/api/v1/repositories/${REPO_ID}/flows?version=0`);
            assert.equal(badVer.status, 400);

            const missingSnap = await request(app).get(`/api/v1/repositories/${REPO_ID}/flows?version=99`);
            assert.equal(missingSnap.status, 404);

            const ok = await request(app).get(`/api/v1/repositories/${REPO_ID}/flows?version=2`);
            assert.equal(ok.status, 200);
            assert.equal(ok.body.success, true);
            assert.equal(ok.body.data.indexVersion, 2);
            assert.equal(ok.body.data.summary.totalRoutes, 1);
            assert.equal(ok.body.data.flows[0].routePath, "/v2");
        } finally {
            if (origReadyState) Object.defineProperty(mongoose.connection, "readyState", origReadyState);
            else delete mongoose.connection.readyState;
            Repository.findById = origRepoFindById;
            RepositoryFile.find = origFileFind;
            CodeSymbol.find = origSymFind;
            CodeRelationship.find = origRelFind;
            CodeChunk.find = origChunkFind;
        }
    });
});
