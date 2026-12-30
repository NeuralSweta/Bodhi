const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { analyzeStaticRequestFlows } = require("../src/intelligence/graph/staticFlowAnalyzer");
const { buildStaticDependencyGraph } = require("../src/intelligence/graph/staticGraphAnalyzer");
const { analyzeChangeReview } = require("../src/intelligence/diff/changeReviewAnalyzer");
const hybridRetrieval = require("../src/modules/mentor/hybridRetrieval.service");
const archService = require("../src/modules/architecture/architecture.service");
const {
    shouldAttachGraphIntelligence,
    formatStaticIntelligenceNote,
    buildMentorContext
} = require("../src/modules/mentor/mentorContext.service");

describe("Product Intelligence Bridge: Multiline Inline Route & Mentor Static Context", () => {
    it("classifies multiline inline Express route mounts cleanly instead of leaking raw snippets", () => {
        const result = analyzeStaticRequestFlows({
            repositoryId: "repo-1",
            indexVersion: 3,
            files: [{ path: "backend/src/app.js" }],
            symbols: [],
            relationships: [
                {
                    sourceFilePath: "backend/src/app.js",
                    relationshipType: "mounts_route",
                    targetModule: "GET /api/v1/health -> (_req, res) => {\n    res.status(200).json({ ok: true });\n}",
                    evidence: "GET /api/v1/health -> (_req, res) => {\n    res.status(200).json({ ok: true });\n}",
                    line: 92
                }
            ]
        });

        assert.equal(result.summary.inlineHandlers, 1);
        assert.equal(result.summary.unresolvedHandlers, 0);
        const flow = result.flows[0];
        assert.equal(flow.method, "GET");
        assert.equal(flow.routePath, "/api/v1/health");
        assert.equal(flow.handler, "inline");
        assert.equal(flow.status, "inline_handler");
    });

    it("attaches compact static graph intelligence only for relevant architecture/impact/health questions", () => {
        assert.equal(shouldAttachGraphIntelligence("What are the architecture hotspots and cycles?"), true);
        assert.equal(shouldAttachGraphIntelligence("What is the blast radius if I refactor ApiError?"), true);
        assert.equal(shouldAttachGraphIntelligence("What does parseGitHubRepoUrl return?"), false);

        const note = formatStaticIntelligenceNote({
            indexVersion: 3,
            metrics: {
                nodeCount: 85,
                edgeCount: 210,
                importCycleCount: 0,
                crossLayerViolationCount: 0,
                avgFanIn: 1.6,
                maxFanIn: 10,
                avgFanOut: 1.6,
                maxFanOut: 17
            },
            hotspots: [
                { path: "backend/src/utils/ApiError.js", directDependents: 10, transitiveDependents: 14, layer: "module" }
            ]
        });

        assert.ok(note.includes("STATIC_GRAPH_INTELLIGENCE snapshot=v3"));
        assert.ok(note.includes("Nodes=85, Edges=210, ImportCycles=0"));
        assert.ok(note.includes("backend/src/utils/ApiError.js (direct=10, transitive=14, layer=module)"));
    });

    it("prepends static graph intelligence onto context.context (the field mentor.service.js reads)", async () => {
        const origRetrieve = hybridRetrieval.retrieveHybridContext;
        const origHealth = archService.getRepositoryHealth;

        // Note: mentorContext.service.js captures references at require time, so test the module
        // contract via require cache reload with stubbed dependencies.
        const ctxPath = require.resolve("../src/modules/mentor/mentorContext.service");
        const savedCtxMod = require.cache[ctxPath];

        hybridRetrieval.retrieveHybridContext = async () => ({
            context: "RETRIEVED_CHUNK_BODY",
            citations: [],
            intent: "architecture"
        });
        archService.getRepositoryHealth = async () => ({
            indexVersion: 3,
            metrics: {
                nodeCount: 10,
                edgeCount: 12,
                importCycleCount: 0,
                crossLayerViolationCount: 0,
                avgFanIn: 1.2,
                maxFanIn: 4,
                avgFanOut: 1.2,
                maxFanOut: 3
            },
            hotspots: [{ path: "src/core.js", directDependents: 4, transitiveDependents: 2, layer: "module" }]
        });

        try {
            delete require.cache[ctxPath];
            const freshCtx = require("../src/modules/mentor/mentorContext.service");
            const out = await freshCtx.buildMentorContext(
                { _id: "64f1a2b3c4d5e6f7a8b9c0d1", activeIndexVersion: 3 },
                "Explain this repository's architecture and hotspots"
            );
            assert.equal(out.staticIntelligenceAttached, true);
            assert.ok(out.context.startsWith("[STATIC_GRAPH_INTELLIGENCE snapshot=v3]"));
            assert.ok(out.context.includes("RETRIEVED_CHUNK_BODY"));
            assert.equal(out.staticIntelligence.topHotspots[0], "src/core.js");
        } finally {
            hybridRetrieval.retrieveHybridContext = origRetrieve;
            archService.getRepositoryHealth = origHealth;
            if (savedCtxMod) require.cache[ctxPath] = savedCtxMod;
        }
    });

    it("surfaces symbol-level call-site evidence (direct_ast vs static_inference) in change review", () => {
        const graph = buildStaticDependencyGraph({
            repositoryId: "repo-1",
            indexVersion: 3,
            files: [
                { path: "src/services/user.service.js" },
                { path: "src/controllers/user.controller.js" },
                { path: "src/utils/importer.js" }
            ],
            relationships: [
                { sourceFilePath: "src/controllers/user.controller.js", targetFilePath: "src/services/user.service.js", relationshipType: "calls", evidence: "Call to findUser at line 12", line: 12 },
                { sourceFilePath: "src/utils/importer.js", targetFilePath: "src/services/user.service.js", relationshipType: "imports", evidence: "cjs_require at line 1", line: 1 }
            ]
        });
        const diff = "diff --git a/src/services/user.service.js b/src/services/user.service.js\n--- a/src/services/user.service.js\n+++ b/src/services/user.service.js\n@@ -1,2 +1,3 @@\n+export function findUser() {}";
        const review = analyzeChangeReview({ repositoryId: "repo-1", indexVersion: 3, rawDiff: diff, graph });
        const callers = review.changedFiles[0].symbolCallers;
        assert.equal(callers.length, 1);
        assert.equal(callers[0].callerFile, "src/controllers/user.controller.js");
        assert.equal(callers[0].relationshipType, "calls");
        assert.equal(callers[0].evidenceCategory, "direct_ast");
        assert.equal(callers[0].evidenceLine, 12);
    });
});
