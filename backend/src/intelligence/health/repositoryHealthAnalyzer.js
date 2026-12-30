/**
 * Phase 6: Deterministic Repository Quality Intelligence & Architectural Health Analyzer.
 *
 * Reuses Phase 2 cycle detection (Tarjan SCC), Phase 3 layer classification, and
 * Phase 4 reverse-BFS impact analysis. Emits transparent measured indicators and
 * evidence-backed findings — NO arbitrary overall percentage score and NO AI speculation.
 */

const {
    detectCircularDependencies,
    analyzeReverseImpact
} = require("../graph/staticGraphAnalyzer");
const { classifyLayer } = require("../graph/staticFlowAnalyzer");

const DEFAULT_THRESHOLDS = {
    highFanIn: 5,
    highFanOut: 8,
    hotspotImpact: 10,
    largeFileLines: 500
};

const LAYER_ORDER = {
    route: 0,
    middleware: 1,
    controller: 2,
    service: 3,
    model: 4
};

const isCrossLayerViolation = (sourceLayer, targetLayer) => {
    if (!(sourceLayer in LAYER_ORDER) || !(targetLayer in LAYER_ORDER)) return false;
    return (
        (sourceLayer === "model" && (targetLayer === "service" || targetLayer === "controller" || targetLayer === "route")) ||
        (sourceLayer === "service" && (targetLayer === "controller" || targetLayer === "route"))
    );
};

const analyzeRepositoryHealth = ({
    repositoryId = null,
    indexVersion = null,
    graph,
    files = [],
    thresholds = {}
} = {}) => {
    const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
    const nodes = (graph?.nodes || []).filter((n) => !n.isExternal);
    const edges = (graph?.edges || []).filter((e) => !e.isExternal);
    const importEdges = edges.filter((e) => e.relationshipType === "imports");

    const fileMetaByPath = new Map();
    for (const f of files) {
        if (f?.path) fileMetaByPath.set(f.path, f);
    }

    // Fan-in / Fan-out computed on deduplicated internal edges (source -> target)
    const fanIn = new Map();
    const fanOut = new Map();
    const incomingEvidence = new Map();
    const outgoingEvidence = new Map();
    for (const n of nodes) {
        fanIn.set(n.id, new Set());
        fanOut.set(n.id, new Set());
        incomingEvidence.set(n.id, []);
        outgoingEvidence.set(n.id, []);
    }

    for (const edge of edges) {
        if (edge.source === edge.target) continue;
        if (fanOut.has(edge.source)) {
            fanOut.get(edge.source).add(edge.target);
            outgoingEvidence.get(edge.source).push(edge);
        }
        if (fanIn.has(edge.target)) {
            fanIn.get(edge.target).add(edge.source);
            incomingEvidence.get(edge.target).push(edge);
        }
    }

    // Module-level cycle detection on import edges only (avoids intra-file call self-loop noise)
    const importGraph = {
        nodes,
        edges: importEdges
    };
    const cycleReport = detectCircularDependencies(importGraph);
    const cycleMembers = new Set((cycleReport.cycles || []).flatMap((c) => c.members || []));

    const findings = [];
    const recommendations = [];

    // 1. Dependency cycles (measured_fact)
    for (const cycle of cycleReport.cycles || []) {
        findings.push({
            type: "DEPENDENCY_CYCLE",
            category: "measured_fact",
            severity: "high",
            file: cycle.members[0] || null,
            symbol: null,
            indexVersion,
            measuredValue: cycle.size,
            threshold: 1,
            rule: "SCC size > 1 or self-loop on static import edges",
            explanation: `Circular import dependency involving ${cycle.size} file(s): ${cycle.members.join(" -> ")}.`,
            evidence: (cycle.edges || []).slice(0, 6).map((e) => ({
                source: e.source,
                target: e.target,
                relationshipType: e.relationshipType,
                line: e.line ?? null,
                evidence: e.evidence || ""
            })),
            uncertainty: "Static import edges only; runtime lazy requires or DI containers may differ."
        });

        recommendations.push({
            priority: "high",
            findingType: "DEPENDENCY_CYCLE",
            file: cycle.members[0] || null,
            reason: `Import cycle spans ${cycle.size} module(s), which can cause initialization ordering issues and tighter coupling.`,
            evidence: cycle.members.join(" -> "),
            suggestedInvestigation: "Inspect shared symbols in the cycle and evaluate extracting common types or helpers into a leaf module.",
            potentialBenefit: "Improves module initialization predictability and testability.",
            uncertainty: "Not all import cycles cause runtime bugs."
        });
    }

    // 2. Cross-layer dependency violations (heuristic_warning)
    const crossLayerSeen = new Set();
    for (const edge of edges) {
        if (edge.source === edge.target) continue;
        const srcLayer = classifyLayer(edge.source);
        const tgtLayer = classifyLayer(edge.target);
        if (!isCrossLayerViolation(srcLayer, tgtLayer)) continue;

        const key = `${edge.source}\0${edge.target}`;
        if (crossLayerSeen.has(key)) continue;
        crossLayerSeen.add(key);

        findings.push({
            type: "CROSS_LAYER_DEPENDENCY",
            category: "heuristic_warning",
            severity: "medium",
            file: edge.source,
            symbol: null,
            indexVersion,
            measuredValue: `${srcLayer} -> ${tgtLayer}`,
            threshold: "Layered architecture direction (route -> controller -> service -> model)",
            rule: "Lower architectural layer depends on higher HTTP/routing layer",
            explanation: `${srcLayer} file "${edge.source}" statically depends on ${tgtLayer} file "${edge.target}" (${edge.relationshipType}).`,
            evidence: [{
                source: edge.source,
                target: edge.target,
                relationshipType: edge.relationshipType,
                line: edge.line ?? null,
                evidence: edge.evidence || ""
            }],
            uncertainty: "Layer classification is path-based heuristic; verify whether this file truly belongs to that layer."
        });

        recommendations.push({
            priority: "medium",
            findingType: "CROSS_LAYER_DEPENDENCY",
            file: edge.source,
            reason: `Upward dependency from ${srcLayer} to ${tgtLayer} weakens separation of concerns.`,
            evidence: `${edge.source} -> ${edge.target} (${edge.relationshipType}${edge.line ? ` at line ${edge.line}` : ""})`,
            suggestedInvestigation: "Check whether shared utilities or constants can be moved to a neutral module.",
            potentialBenefit: "Reduces coupling between domain logic and HTTP transport layer.",
            uncertainty: "Path-based layer inference may occasionally misclassify helper files."
        });
    }

    // 3. High fan-in, High fan-out, Large files, Isolated source modules
    const fanInValues = [];
    const fanOutValues = [];
    let isolatedNodeCount = 0;

    for (const node of nodes) {
        const inCount = fanIn.get(node.id)?.size || 0;
        const outCount = fanOut.get(node.id)?.size || 0;
        fanInValues.push(inCount);
        fanOutValues.push(outCount);

        const meta = fileMetaByPath.get(node.id);
        const category = meta?.category || node.category || "other";

        if (inCount === 0 && outCount === 0 && category === "source") {
            isolatedNodeCount += 1;
            findings.push({
                type: "ISOLATED_MODULE",
                category: "measured_fact",
                severity: "info",
                file: node.id,
                symbol: null,
                indexVersion,
                measuredValue: 0,
                threshold: "fanIn == 0 && fanOut == 0",
                rule: "Source file has no extracted internal incoming or outgoing dependencies",
                explanation: `Source file "${node.id}" has zero extracted internal dependencies and zero internal dependents in snapshot v${indexVersion ?? "?"}.`,
                evidence: [],
                uncertainty: "Entry points, CLI scripts, dynamic imports, or test fixtures often appear isolated in static graphs."
            });
        }

        if (inCount >= t.highFanIn) {
            findings.push({
                type: "HIGH_FAN_IN",
                category: "heuristic_warning",
                severity: "medium",
                file: node.id,
                symbol: null,
                indexVersion,
                measuredValue: inCount,
                threshold: t.highFanIn,
                rule: `Unique internal dependents >= ${t.highFanIn}`,
                explanation: `Module "${node.id}" is depended on directly by ${inCount} unique internal files.`,
                evidence: (incomingEvidence.get(node.id) || []).slice(0, 6).map((e) => ({
                    source: e.source,
                    target: e.target,
                    relationshipType: e.relationshipType,
                    line: e.line ?? null,
                    evidence: e.evidence || ""
                })),
                uncertainty: "High fan-in is normal for core utilities (e.g., error classes or loggers) and does not prove poor design."
            });
        }

        if (outCount >= t.highFanOut) {
            findings.push({
                type: "HIGH_FAN_OUT",
                category: "heuristic_warning",
                severity: "low",
                file: node.id,
                symbol: null,
                indexVersion,
                measuredValue: outCount,
                threshold: t.highFanOut,
                rule: `Unique internal dependencies >= ${t.highFanOut}`,
                explanation: `Module "${node.id}" directly depends on ${outCount} unique internal files.`,
                evidence: (outgoingEvidence.get(node.id) || []).slice(0, 6).map((e) => ({
                    source: e.source,
                    target: e.target,
                    relationshipType: e.relationshipType,
                    line: e.line ?? null,
                    evidence: e.evidence || ""
                })),
                uncertainty: "Entry points and orchestrator services naturally exhibit higher fan-out."
            });
        }

        const lineCount = Number(meta?.lineCount) || 0;
        if (lineCount >= t.largeFileLines) {
            findings.push({
                type: "LARGE_FILE",
                category: "heuristic_warning",
                severity: "low",
                file: node.id,
                symbol: null,
                indexVersion,
                measuredValue: lineCount,
                threshold: t.largeFileLines,
                rule: `Source lineCount >= ${t.largeFileLines}`,
                explanation: `File "${node.id}" contains ${lineCount} lines, which may warrant review for cohesion.`,
                evidence: [],
                uncertainty: "Line count alone does not prove low maintainability or high cyclomatic complexity."
            });
        }
    }

    // 4. Architecture hotspots (reuse Phase 4 analyzeReverseImpact on top fan-in candidates)
    const candidateNodes = [...nodes]
        .map((n) => ({
            id: n.id,
            inCount: fanIn.get(n.id)?.size || 0,
            outCount: fanOut.get(n.id)?.size || 0
        }))
        .filter((c) => c.inCount >= 2 || cycleMembers.has(c.id))
        .sort((a, b) => b.inCount - a.inCount || b.outCount - a.outCount || a.id.localeCompare(b.id))
        .slice(0, 12);

    const hotspots = [];
    for (const cand of candidateNodes) {
        const impact = analyzeReverseImpact(graph, cand.id, { maxDepth: 8, maxResults: 50 });
        const layersImpacted = Object.entries(impact.affectedByLayer || {})
            .filter(([, arr]) => Array.isArray(arr) && arr.length > 0)
            .map(([layer]) => layer);

        if (impact.totalAffectedCount >= t.hotspotImpact || cycleMembers.has(cand.id) || cand.inCount >= t.highFanIn) {
            hotspots.push({
                path: cand.id,
                layer: classifyLayer(cand.id),
                directDependents: impact.summary.directCount,
                transitiveDependents: impact.summary.transitiveCount,
                totalPotentialImpact: impact.summary.totalAffectedCount,
                fanOut: cand.outCount,
                inCycle: cycleMembers.has(cand.id),
                layersImpacted,
                category: cycleMembers.has(cand.id) ? "measured_fact" : "potential_risk",
                evidence: (impact.directDependents || []).slice(0, 5).map((d) => ({
                    source: d.path,
                    relationshipType: d.relationshipType,
                    line: d.evidenceLine ?? null,
                    evidence: d.evidence || ""
                })),
                explanation: `Static potential impact covers ${impact.summary.totalAffectedCount} file(s) across ${layersImpacted.length} layer(s) (${layersImpacted.join(", ") || "none"}).`
            });
        }
    }

    hotspots.sort((a, b) =>
        b.totalPotentialImpact - a.totalPotentialImpact ||
        b.directDependents - a.directDependents ||
        a.path.localeCompare(b.path)
    );

    const topHotspot = hotspots[0];
    if (topHotspot && topHotspot.totalPotentialImpact >= t.hotspotImpact) {
        recommendations.push({
            priority: "medium",
            findingType: "ARCHITECTURE_HOTSPOT",
            file: topHotspot.path,
            reason: `Broad static blast radius: ${topHotspot.totalPotentialImpact} potentially affected file(s) (${topHotspot.directDependents} direct, ${topHotspot.transitiveDependents} transitive).`,
            evidence: `Impacted layers: ${topHotspot.layersImpacted.join(", ") || "none"}`,
            suggestedInvestigation: "Keep interfaces stable and prioritize regression tests before modifying this module.",
            potentialBenefit: "Reduces unintended downstream impact during refactoring.",
            uncertainty: "Static potential impact does not guarantee runtime breakage."
        });
    }

    // Sort findings deterministically by severity then type then file
    const severityRank = { high: 0, medium: 1, low: 2, info: 3 };
    findings.sort((a, b) =>
        (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9) ||
        a.type.localeCompare(b.type) ||
        String(a.file || "").localeCompare(String(b.file || ""))
    );

    const severityDistribution = {
        high: findings.filter((f) => f.severity === "high").length,
        medium: findings.filter((f) => f.severity === "medium").length,
        low: findings.filter((f) => f.severity === "low").length,
        info: findings.filter((f) => f.severity === "info").length
    };

    const avg = (arr) => (arr.length ? Number((arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2)) : 0);

    return {
        repositoryId: repositoryId ? String(repositoryId) : null,
        indexVersion: indexVersion ?? null,
        analysisType: "static_architectural_health",
        scoreProvided: false,
        scoreRationale: "Transparent measured indicators and evidence-backed findings are reported instead of an arbitrary single percentage score.",
        disclaimer: "Static architectural health analysis — heuristic warnings indicate areas for human review, not confirmed runtime defects.",
        thresholds: t,
        metrics: {
            nodeCount: nodes.length,
            edgeCount: edges.length,
            importEdgeCount: importEdges.length,
            importCycleCount: cycleReport.cycleCount || 0,
            crossLayerViolationCount: crossLayerSeen.size,
            isolatedSourceModuleCount: isolatedNodeCount,
            avgFanIn: avg(fanInValues),
            maxFanIn: fanInValues.length ? Math.max(...fanInValues) : 0,
            avgFanOut: avg(fanOutValues),
            maxFanOut: fanOutValues.length ? Math.max(...fanOutValues) : 0,
            hotspotCount: hotspots.length,
            findingCount: findings.length
        },
        severityDistribution,
        findings,
        hotspots: hotspots.slice(0, 8),
        recommendations: recommendations.slice(0, 10),
        limitations: [
            "Metrics are derived from statically extracted imports, calls, and route mounts in the selected snapshot.",
            "No arbitrary composite health score is generated; evaluate each indicator in context.",
            "Layer classification uses file path conventions and may occasionally misclassify non-standard modules.",
            "High fan-in or large file size can be legitimate for core utilities and does not prove a defect."
        ]
    };
};

module.exports = {
    DEFAULT_THRESHOLDS,
    isCrossLayerViolation,
    analyzeRepositoryHealth
};
