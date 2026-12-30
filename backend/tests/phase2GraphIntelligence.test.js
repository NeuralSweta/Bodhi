process.env.NODE_ENV = "test";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const request = require("supertest");

const app = require("../src/app");
const Repository = require("../src/models/Repository");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeRelationship = require("../src/models/CodeRelationship");
const {
    buildStaticDependencyGraph,
    detectCircularDependencies,
    analyzeReverseImpact,
    diffArchitectureSnapshots
} = require("../src/intelligence/graph/staticGraphAnalyzer");

const REPO_ID = "64f1a2b3c4d5e6f7a8b9c0d1";
const OTHER_REPO_ID = "64f1a2b3c4d5e6f7a8b9c0d2";

const makeChain = (rows) => ({
    select: () => ({
        lean: async () => rows
    }),
    lean: async () => rows
});

describe("Phase 2: Static Graph Builder", () => {
    it("deduplicates edges, orders deterministically, skips unresolved internal targets, and excludes externals by default", () => {
        const graph = buildStaticDependencyGraph({
            repositoryId: REPO_ID,
            indexVersion: 2,
            files: [
                { path: "src/b.js", language: "JavaScript", category: "source", parseStatus: "parsed" },
                { path: "src/a.js", language: "JavaScript", category: "source", parseStatus: "parsed", isEntryPoint: true }
            ],
            relationships: [
                { sourceFilePath: "src/a.js", targetFilePath: "src/b.js", relationshipType: "imports", isExternal: false, line: 1 },
                { sourceFilePath: "src/a.js", targetFilePath: "src/b.js", relationshipType: "imports", isExternal: false, line: 2 },
                { sourceFilePath: "src/a.js", targetFilePath: null, targetModule: "./missing", relationshipType: "imports", isExternal: false },
                { sourceFilePath: "src/a.js", targetFilePath: null, targetModule: "express", relationshipType: "imports", isExternal: true }
            ]
        });

        assert.equal(graph.analysisType, "static");
        assert.equal(graph.edgeDirection, "source_depends_on_target");
        assert.deepEqual(graph.nodes.map((n) => n.id), ["src/a.js", "src/b.js"]);
        assert.equal(graph.edges.length, 1);
        assert.equal(graph.stats.edgeCount, 1);
        assert.equal(graph.stats.externalNodeCount, 0);
    });
});

describe("Phase 2: Circular Dependency Detection (Tarjan SCC)", () => {
    it("handles empty graph, acyclic chain, and ordinary shared dependencies without false cycles", () => {
        const empty = detectCircularDependencies(buildStaticDependencyGraph({}));
        assert.equal(empty.hasCycles, false);
        assert.equal(empty.cycleCount, 0);

        const acyclic = buildStaticDependencyGraph({
            files: [{ path: "a.js" }, { path: "b.js" }, { path: "c.js" }],
            relationships: [
                { sourceFilePath: "a.js", targetFilePath: "b.js", relationshipType: "imports" },
                { sourceFilePath: "c.js", targetFilePath: "b.js", relationshipType: "imports" }
            ]
        });
        assert.equal(detectCircularDependencies(acyclic).hasCycles, false);
    });

    it("detects simple 2-node cycle, multi-node cycle, self-loop, disconnected graph, and duplicate edges", () => {
        const graph = buildStaticDependencyGraph({
            files: [
                { path: "a.js" }, { path: "b.js" },
                { path: "c.js" }, { path: "d.js" }, { path: "e.js" },
                { path: "self.js" }, { path: "iso.js" }
            ],
            relationships: [
                { sourceFilePath: "a.js", targetFilePath: "b.js", relationshipType: "imports" },
                { sourceFilePath: "b.js", targetFilePath: "a.js", relationshipType: "imports" },
                { sourceFilePath: "b.js", targetFilePath: "a.js", relationshipType: "imports" },
                { sourceFilePath: "c.js", targetFilePath: "d.js", relationshipType: "imports" },
                { sourceFilePath: "d.js", targetFilePath: "e.js", relationshipType: "calls" },
                { sourceFilePath: "e.js", targetFilePath: "c.js", relationshipType: "imports" },
                { sourceFilePath: "self.js", targetFilePath: "self.js", relationshipType: "calls" }
            ]
        });

        const result = detectCircularDependencies(graph);
        assert.equal(result.hasCycles, true);
        assert.equal(result.cycleCount, 3);
        assert.equal(result.affectedNodeCount, 6);
        assert.deepEqual(result.cycles[0].members, ["a.js", "b.js"]);
        assert.deepEqual(result.cycles[1].members, ["c.js", "d.js", "e.js"]);
        assert.deepEqual(result.cycles[2].members, ["self.js"]);
        assert.equal(result.cycles[2].isSelfLoop, true);
    });
});

describe("Phase 2: Reverse Dependency Impact Analysis", () => {
    it("computes direct & transitive dependents, handles no-dependents, cycles, and missing targets deterministically", () => {
        const graph = buildStaticDependencyGraph({
            files: [{ path: "app.js" }, { path: "service.js" }, { path: "model.js" }, { path: "leaf.js" }, { path: "x.js" }, { path: "y.js" }],
            relationships: [
                { sourceFilePath: "app.js", targetFilePath: "service.js", relationshipType: "imports" },
                { sourceFilePath: "service.js", targetFilePath: "model.js", relationshipType: "imports" },
                { sourceFilePath: "x.js", targetFilePath: "y.js", relationshipType: "imports" },
                { sourceFilePath: "y.js", targetFilePath: "x.js", relationshipType: "imports" }
            ]
        });

        const modelImpact = analyzeReverseImpact(graph, "model.js");
        assert.equal(modelImpact.found, true);
        assert.equal(modelImpact.analysisType, "static_potential_impact");
        assert.deepEqual(modelImpact.directDependents.map((d) => d.path), ["service.js"]);
        assert.deepEqual(modelImpact.transitiveDependents.map((d) => ({ path: d.path, depth: d.depth })), [{ path: "app.js", depth: 2 }]);

        const appImpact = analyzeReverseImpact(graph, "app.js");
        assert.equal(appImpact.totalAffectedCount, 0);

        const cyclicImpact = analyzeReverseImpact(graph, "x.js");
        assert.deepEqual(cyclicImpact.affectedFiles, ["y.js"]);

        const missingImpact = analyzeReverseImpact(graph, "nonexistent.js");
        assert.equal(missingImpact.found, false);
        assert.equal(missingImpact.totalAffectedCount, 0);
    });
});

describe("Phase 2: Architecture Snapshot Diff", () => {
    it("detects identical snapshots, added/removed files, added/removed/changed edges, and rejects mixed repositories", () => {
        const baseGraph = buildStaticDependencyGraph({
            repositoryId: REPO_ID,
            indexVersion: 1,
            files: [{ path: "a.js" }, { path: "b.js" }, { path: "old.js" }],
            relationships: [
                { sourceFilePath: "a.js", targetFilePath: "b.js", relationshipType: "imports" },
                { sourceFilePath: "a.js", targetFilePath: "old.js", relationshipType: "imports" }
            ]
        });

        const identical = diffArchitectureSnapshots({ baseGraph, targetGraph: baseGraph, baseVersion: 1, targetVersion: 1 });
        assert.equal(identical.hasChanges, false);

        const targetGraph = buildStaticDependencyGraph({
            repositoryId: REPO_ID,
            indexVersion: 2,
            files: [{ path: "a.js" }, { path: "b.js" }, { path: "new.js" }],
            relationships: [
                { sourceFilePath: "a.js", targetFilePath: "b.js", relationshipType: "imports" },
                { sourceFilePath: "a.js", targetFilePath: "b.js", relationshipType: "calls" },
                { sourceFilePath: "a.js", targetFilePath: "new.js", relationshipType: "imports" }
            ]
        });

        const diff = diffArchitectureSnapshots({ baseGraph, targetGraph, baseVersion: 1, targetVersion: 2 });
        assert.equal(diff.hasChanges, true);
        assert.deepEqual(diff.addedNodes, ["new.js"]);
        assert.deepEqual(diff.removedNodes, ["old.js"]);
        assert.equal(diff.addedEdges.length, 2);
        assert.equal(diff.removedEdges.length, 1);
        assert.equal(diff.changedRelationships.length, 1);

        const otherRepoGraph = buildStaticDependencyGraph({ repositoryId: OTHER_REPO_ID, indexVersion: 1 });
        assert.throws(
            () => diffArchitectureSnapshots({ baseGraph, targetGraph: otherRepoGraph, baseVersion: 1, targetVersion: 1 }),
            /different repositories/i
        );
    });
});

describe("Phase 2: API Endpoints & Snapshot Isolation", () => {
    it("serves /graph, /cycles, /impact, /diff with validation and strict indexVersion scoping", async () => {
        const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, "readyState");
        const origRepoFindById = Repository.findById;
        const origFileFind = RepositoryFile.find;
        const origRelFind = CodeRelationship.find;
        const capturedFilters = [];

        Object.defineProperty(mongoose.connection, "readyState", { value: 1, configurable: true });
        Repository.findById = () => makeChain({ _id: REPO_ID, activeIndexVersion: 2 });
        RepositoryFile.find = (filter) => {
            capturedFilters.push({ model: "file", filter });
            if (filter.indexVersion === 1) return makeChain([{ path: "a.js" }, { path: "b.js" }]);
            if (filter.indexVersion === 2) return makeChain([{ path: "a.js" }, { path: "b.js" }, { path: "c.js" }]);
            return makeChain([]);
        };
        CodeRelationship.find = (filter) => {
            capturedFilters.push({ model: "rel", filter });
            if (filter.indexVersion === 1) {
                return makeChain([{ sourceFilePath: "a.js", targetFilePath: "b.js", relationshipType: "imports", isExternal: false }]);
            }
            if (filter.indexVersion === 2) {
                return makeChain([
                    { sourceFilePath: "a.js", targetFilePath: "b.js", relationshipType: "imports", isExternal: false },
                    { sourceFilePath: "b.js", targetFilePath: "c.js", relationshipType: "imports", isExternal: false },
                    { sourceFilePath: "c.js", targetFilePath: "b.js", relationshipType: "imports", isExternal: false }
                ]);
            }
            return makeChain([]);
        };

        try {
            const gRes = await request(app).get(`/api/v1/repositories/${REPO_ID}/graph`);
            assert.equal(gRes.status, 200);
            assert.equal(gRes.body.data.indexVersion, 2);
            assert.equal(gRes.body.data.stats.nodeCount, 3);

            const cRes = await request(app).get(`/api/v1/repositories/${REPO_ID}/cycles`);
            assert.equal(cRes.status, 200);
            assert.equal(cRes.body.data.hasCycles, true);
            assert.deepEqual(cRes.body.data.cycles[0].members, ["b.js", "c.js"]);

            const iRes = await request(app).get(`/api/v1/repositories/${REPO_ID}/impact?targetPath=c.js`);
            assert.equal(iRes.status, 200);
            assert.deepEqual(iRes.body.data.affectedFiles, ["b.js", "a.js"]);

            const dRes = await request(app).get(`/api/v1/repositories/${REPO_ID}/diff?baseVersion=1&targetVersion=2`);
            assert.equal(dRes.status, 200);
            assert.deepEqual(dRes.body.data.addedNodes, ["c.js"]);

            const badDiff = await request(app).get(`/api/v1/repositories/${REPO_ID}/diff?baseVersion=0&targetVersion=2`);
            assert.equal(badDiff.status, 400);

            const missingSnap = await request(app).get(`/api/v1/repositories/${REPO_ID}/graph?indexVersion=99`);
            assert.equal(missingSnap.status, 404);

            assert.ok(capturedFilters.every((c) => c.filter.repositoryId === REPO_ID));
        } finally {
            if (origReadyState) Object.defineProperty(mongoose.connection, "readyState", origReadyState);
            Repository.findById = origRepoFindById;
            RepositoryFile.find = origFileFind;
            CodeRelationship.find = origRelFind;
        }
    });
});
