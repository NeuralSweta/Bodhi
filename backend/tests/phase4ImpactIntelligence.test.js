const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
    buildStaticDependencyGraph,
    analyzeReverseImpact,
    diffArchitectureSnapshots
} = require("../src/intelligence/graph/staticGraphAnalyzer");

describe("Phase 4: Evidence-Grounded Change Impact Intelligence", () => {
    it("returns full reverse impact paths, per-hop evidence, layer breakdown, and direct/transitive classification", () => {
        const graph = buildStaticDependencyGraph({
            repositoryId: "repo-1",
            indexVersion: 3,
            files: [
                { path: "src/models/User.js" },
                { path: "src/services/user.service.js" },
                { path: "src/controllers/user.controller.js" },
                { path: "src/routes/user.routes.js" },
                { path: "src/utils/unrelated.js" }
            ],
            relationships: [
                { sourceFilePath: "src/services/user.service.js", targetFilePath: "src/models/User.js", relationshipType: "imports", evidence: "cjs_require at line 1", line: 1, confidence: 1.0 },
                { sourceFilePath: "src/controllers/user.controller.js", targetFilePath: "src/services/user.service.js", relationshipType: "calls", evidence: "Call to findUser at line 10", line: 10, confidence: 0.85 },
                { sourceFilePath: "src/routes/user.routes.js", targetFilePath: "src/controllers/user.controller.js", relationshipType: "mounts_route", evidence: "GET /users -> getUser at line 6", line: 6, confidence: 0.9 }
            ]
        });

        const impact = analyzeReverseImpact(graph, "src/models/User.js", { maxDepth: 10 });
        assert.equal(impact.found, true);
        assert.equal(impact.targetLayer, "model");
        assert.equal(impact.analysisType, "static_potential_impact");
        assert.equal(impact.summary.directCount, 1);
        assert.equal(impact.summary.transitiveCount, 2);
        assert.equal(impact.summary.affectedServiceCount, 1);
        assert.equal(impact.summary.affectedControllerCount, 1);
        assert.equal(impact.summary.affectedRouteCount, 1);
        assert.equal(impact.affectedFiles.includes("src/utils/unrelated.js"), false);

        const direct = impact.directDependents[0];
        assert.equal(direct.path, "src/services/user.service.js");
        assert.equal(direct.classification, "direct_static_dependency");
        assert.equal(direct.evidence, "cjs_require at line 1");
        assert.equal(direct.evidenceLine, 1);
        assert.deepEqual(direct.impactPath, ["src/models/User.js", "src/services/user.service.js"]);

        const routeDep = impact.transitiveDependents.find((d) => d.layer === "route");
        assert.equal(routeDep.depth, 3);
        assert.equal(routeDep.classification, "transitive_static_dependency");
        assert.deepEqual(routeDep.impactPath, [
            "src/models/User.js",
            "src/services/user.service.js",
            "src/controllers/user.controller.js",
            "src/routes/user.routes.js"
        ]);
        assert.equal(routeDep.pathEdges.length, 3);
        assert.equal(routeDep.pathEdges[2].relationshipType, "mounts_route");
    });

    it("handles cycles, truncation limits, and missing targets safely", () => {
        const graph = buildStaticDependencyGraph({
            repositoryId: "repo-1",
            indexVersion: 1,
            files: [{ path: "src/a.js" }, { path: "src/b.js" }, { path: "src/c.js" }],
            relationships: [
                { sourceFilePath: "src/a.js", targetFilePath: "src/b.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/b.js", targetFilePath: "src/c.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/c.js", targetFilePath: "src/a.js", relationshipType: "imports", line: 1 }
            ]
        });

        const cyclic = analyzeReverseImpact(graph, "src/a.js", { maxDepth: 10, maxResults: 1 });
        assert.equal(cyclic.found, true);
        assert.equal(cyclic.totalAffectedCount, 2);
        assert.equal(cyclic.truncated, true);
        assert.equal(cyclic.affectedFiles.length, 1);

        const missing = analyzeReverseImpact(graph, "src/does-not-exist.js");
        assert.equal(missing.found, false);
        assert.equal(missing.summary.totalAffectedCount, 0);
        assert.deepEqual(missing.affectedByLayer.route, []);
    });

    it("produces grounded changeImpact explanations and affectedByLayer in snapshot diffs", () => {
        const baseGraph = buildStaticDependencyGraph({
            repositoryId: "repo-1",
            indexVersion: 2,
            files: [
                { path: "src/routes/arch.routes.js" },
                { path: "src/controllers/arch.controller.js" }
            ],
            relationships: [
                { sourceFilePath: "src/routes/arch.routes.js", targetFilePath: "src/controllers/arch.controller.js", relationshipType: "imports", line: 1 }
            ]
        });
        const targetGraph = buildStaticDependencyGraph({
            repositoryId: "repo-1",
            indexVersion: 3,
            files: [
                { path: "src/routes/arch.routes.js" },
                { path: "src/controllers/arch.controller.js" },
                { path: "src/services/arch.service.js" }
            ],
            relationships: [
                { sourceFilePath: "src/routes/arch.routes.js", targetFilePath: "src/controllers/arch.controller.js", relationshipType: "imports", line: 1 },
                { sourceFilePath: "src/routes/arch.routes.js", targetFilePath: "src/controllers/arch.controller.js", relationshipType: "mounts_route", line: 10 }
            ]
        });

        const diff = diffArchitectureSnapshots({ baseGraph, targetGraph, baseVersion: 2, targetVersion: 3 });
        assert.equal(diff.hasChanges, true);
        assert.equal(diff.summary.affectedNodeCount, 3);
        assert.deepEqual(diff.changeImpact.affectedByLayer.route, ["src/routes/arch.routes.js"]);
        assert.deepEqual(diff.changeImpact.affectedByLayer.controller, ["src/controllers/arch.controller.js"]);
        assert.deepEqual(diff.changeImpact.affectedByLayer.service, ["src/services/arch.service.js"]);
        assert.ok(diff.changeImpact.explanations.some((e) => e.includes("added mounts_route")));
    });
});
