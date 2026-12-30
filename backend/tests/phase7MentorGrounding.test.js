const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { parseCitations, redactAccidentalSecrets } = require("../src/modules/mentor/evidenceVerifier.service");
const {
    shouldAttachGraphIntelligence,
    formatStaticIntelligenceNote
} = require("../src/modules/mentor/mentorContext.service");

const DATASET_PATH = path.resolve(__dirname, "../evaluation/datasets/mentor-grounding-v1.json");
const ABSTENTION_REGEX = /couldn't verify|insufficient evidence|not found in the indexed repository|cannot verify/i;

describe("Phase 7: End-to-End Mentor Grounding & Evaluation Suite (Offline)", () => {
    it("loads 12-case versioned grounding dataset and reports separate deterministic metrics", () => {
        const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, "utf8"));
        assert.equal(dataset.datasetName, "mentor-grounding-v1");
        assert.equal(dataset.cases.length, 12);

        const knownPaths = new Set([
            "backend/src/utils/ApiError.js",
            "backend/src/middleware/errorHandler.js",
            "backend/src/modules/architecture/architecture.controller.js",
            "backend/src/modules/architecture/architecture.routes.js",
            "backend/src/modules/architecture/architecture.service.js",
            "backend/services/githubService.js",
            "backend/src/modules/analysis/analysis.service.js",
            "backend/src/intelligence/graph/staticGraphAnalyzer.js"
        ]);

        let totalCitations = 0;
        let validCitations = 0;
        let abstentionEchoedMissingPath = 0;
        let abstentionFabricatedCitations = 0;
        let totalRequiredEvidence = 0;
        let matchedRequiredEvidence = 0;
        let abstentionCases = 0;
        let correctAbstentions = 0;
        let graphIntentMatches = 0;

        for (const c of dataset.cases) {
            // Graph intelligence routing precision
            const attaches = shouldAttachGraphIntelligence(c.query);
            if (attaches === c.expectsGraphIntelligence) graphIntentMatches += 1;

            // Citation validity check against known repository files
            const citations = parseCitations(c.mockAnswer, knownPaths);
            if (c.supportStatus === "abstain") {
                abstentionCases += 1;
                if (ABSTENTION_REGEX.test(c.mockAnswer)) correctAbstentions += 1;
                for (const cit of citations) {
                    if (knownPaths.has(cit.path)) {
                        totalCitations += 1;
                        validCitations += 1;
                    } else if (c.query.includes(cit.path)) {
                        // Echoing the user-queried nonexistent path to refuse it is not a hallucinated citation
                        abstentionEchoedMissingPath += 1;
                    } else {
                        abstentionFabricatedCitations += 1;
                    }
                }
            } else {
                for (const cit of citations) {
                    totalCitations += 1;
                    if (knownPaths.has(cit.path)) validCitations += 1;
                }
            }

            // Required evidence coverage check
            const citedPathSet = new Set(citations.map((x) => x.path));
            for (const reqFile of c.requiredEvidenceFiles) {
                totalRequiredEvidence += 1;
                if (citedPathSet.has(reqFile)) matchedRequiredEvidence += 1;
            }
        }

        // Exact numerator / denominator assertions — no single arbitrary score
        assert.equal(validCitations, totalCitations, `Invalid citation found: ${validCitations}/${totalCitations}`);
        assert.equal(abstentionFabricatedCitations, 0, `Abstention case fabricated unqueried path(s): ${abstentionFabricatedCitations}`);
        assert.equal(abstentionEchoedMissingPath, 1, `Expected MG-09 to echo the queried missing path once`);
        assert.ok(totalCitations >= 8, "Expected meaningful citation coverage");
        assert.equal(matchedRequiredEvidence, totalRequiredEvidence, `Evidence coverage gap: ${matchedRequiredEvidence}/${totalRequiredEvidence}`);
        assert.equal(correctAbstentions, abstentionCases, `Abstention gap: ${correctAbstentions}/${abstentionCases}`);
        assert.equal(graphIntentMatches, dataset.cases.length, `Graph routing mismatch: ${graphIntentMatches}/${dataset.cases.length}`);
    });

    it("rejects fabricated citations and redacts accidental secrets in Mentor outputs", () => {
        const knownPaths = new Set(["backend/src/utils/ApiError.js"]);
        const citations = parseCitations("See `backend/src/fake/NonExistent.js:10-20` and `backend/src/utils/ApiError.js:1-10`.", knownPaths);
        const valid = citations.filter((c) => knownPaths.has(c.path));
        const invalid = citations.filter((c) => !knownPaths.has(c.path));

        assert.equal(valid.length, 1);
        assert.equal(invalid.length, 1);
        assert.equal(invalid[0].path, "backend/src/fake/NonExistent.js");

        const redacted = redactAccidentalSecrets("Token leaked: ghp_1234567890abcdefghijklmnop");
        assert.ok(!redacted.includes("ghp_1234567890abcdefghijklmnop"));
    });

    it("preserves static-intelligence snapshot scoping and avoids inventing metrics when absent", () => {
        assert.equal(formatStaticIntelligenceNote(null), "");
        const note = formatStaticIntelligenceNote({
            indexVersion: 3,
            metrics: { nodeCount: 85, edgeCount: 210, importCycleCount: 0, crossLayerViolationCount: 0, avgFanIn: 1.6, maxFanIn: 10, avgFanOut: 1.6, maxFanOut: 17 },
            hotspots: [{ path: "backend/src/utils/ApiError.js", directDependents: 10, transitiveDependents: 14, layer: "module" }]
        });
        assert.ok(note.includes("snapshot=v3"));
        assert.ok(note.includes("ImportCycles=0"));
        assert.ok(!note.includes("runtime"));
    });
});
