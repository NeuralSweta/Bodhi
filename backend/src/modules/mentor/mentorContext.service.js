const { retrieveHybridContext } = require("./hybridRetrieval.service");
const { getRepositoryHealth } = require("../architecture/architecture.service");

const GRAPH_INTENT_REGEX = /\b(architect(?:ure|ural)?|health|hotspots?|cycles?|circular|impact|blast|depend(?:s|ed|enc(?:y|ies))?|imports?|snapshots?|fan[- ]?in|fan[- ]?out|coupling|layers?|refactor(?:ing)?|risks?)\b/i;

/**
 * Formats a compact, deterministic static-intelligence summary from Phase 2-6
 * graph/health analysis so AI Mentor answers are grounded in verified structure
 * rather than chunk similarity alone.
 */
const formatStaticIntelligenceNote = (health) => {
    if (!health || !health.metrics) return "";
    const m = health.metrics;
    const lines = [
        `[STATIC_GRAPH_INTELLIGENCE snapshot=v${health.indexVersion ?? "?"}]`,
        `Nodes=${m.nodeCount}, Edges=${m.edgeCount}, ImportCycles=${m.importCycleCount}, CrossLayerViolations=${m.crossLayerViolationCount}, Avg/MaxFanIn=${m.avgFanIn}/${m.maxFanIn}, Avg/MaxFanOut=${m.avgFanOut}/${m.maxFanOut}.`
    ];
    const topHotspots = (health.hotspots || []).slice(0, 3);
    if (topHotspots.length > 0) {
        lines.push(
            `TopHotspots: ${topHotspots.map((h) => `${h.path} (direct=${h.directDependents}, transitive=${h.transitiveDependents}, layer=${h.layer})`).join("; ")}.`
        );
    }
    return lines.join("\n");
};

const shouldAttachGraphIntelligence = (question = "") => GRAPH_INTENT_REGEX.test(String(question || ""));

/**
 * Backward-compatible wrapper around the hybrid RAG retrieval pipeline,
 * enriched with compact deterministic graph intelligence when relevant.
 */
const buildMentorContext = async (repository, question, options = {}) => {
    const context = await retrieveHybridContext(repository, question, options);

    if (
        !repository?._id ||
        options.skipGraphIntelligence ||
        !shouldAttachGraphIntelligence(question)
    ) {
        return context;
    }

    try {
        const health = await getRepositoryHealth(repository._id, {
            version: repository.activeIndexVersion || null
        });
        const note = formatStaticIntelligenceNote(health);
        if (note && context && typeof context.context === "string") {
            context.context = `${note}\n\n${context.context}`;
            context.staticIntelligenceAttached = true;
            context.staticIntelligence = {
                indexVersion: health.indexVersion,
                metrics: health.metrics,
                topHotspots: (health.hotspots || []).slice(0, 3).map((h) => h.path)
            };
        }
    } catch {
        // Non-blocking: fall back cleanly to standard hybrid RAG context
    }

    return context;
};

module.exports = {
    shouldAttachGraphIntelligence,
    formatStaticIntelligenceNote,
    buildMentorContext
};
