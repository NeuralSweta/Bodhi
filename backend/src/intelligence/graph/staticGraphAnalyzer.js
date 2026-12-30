/**
 * Deterministic static graph intelligence helpers built from snapshot-scoped
 * RepositoryFile and CodeRelationship documents.
 *
 * All relationships and impact results are STATIC INFERENCES extracted from source
 * code (imports, calls, extends, implements, etc.) — never runtime execution traces.
 */

const { classifyLayer } = require("./staticFlowAnalyzer");

const normalizePath = (p) => String(p || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");

const getEdgeKey = (source, target, relationshipType, isExternal) =>
    `${source}\0${target}\0${relationshipType}\0${isExternal ? "1" : "0"}`;

/**
 * Builds a deterministic, deduplicated directed dependency graph.
 * Edge direction: `source -> target` means `source` depends on `target`.
 * Time: O(V + E log E), Space: O(V + E)
 */
const buildStaticDependencyGraph = ({
    repositoryId = null,
    indexVersion = null,
    files = [],
    relationships = [],
    includeExternal = false
} = {}) => {
    const nodesMap = new Map();
    const edgesMap = new Map();

    const ensureNode = (id, meta = {}) => {
        if (!id || nodesMap.has(id)) return;
        nodesMap.set(id, {
            id,
            path: meta.path ?? id,
            isExternal: Boolean(meta.isExternal),
            language: meta.language ?? null,
            category: meta.category ?? (meta.isExternal ? "external" : "unknown"),
            parseStatus: meta.parseStatus ?? null,
            isEntryPoint: Boolean(meta.isEntryPoint)
        });
    };

    for (const file of files) {
        const filePath = normalizePath(file.path);
        if (!filePath) continue;
        ensureNode(filePath, {
            path: filePath,
            isExternal: false,
            language: file.language || null,
            category: file.category || "other",
            parseStatus: file.parseStatus || null,
            isEntryPoint: Boolean(file.isEntryPoint)
        });
    }

    for (const rel of relationships) {
        const isExternal = Boolean(rel.isExternal);
        if (isExternal && !includeExternal) continue;

        const source = normalizePath(rel.sourceFilePath);
        const target = isExternal
            ? String(rel.targetModule || "").trim()
            : normalizePath(rel.targetFilePath);

        // Skip unresolved internal targets safely rather than fabricating nodes
        if (!source || !target) continue;

        ensureNode(source, { path: source, isExternal: false });
        ensureNode(target, { path: target, isExternal });

        const relationshipType = String(rel.relationshipType || "imports");
        const key = getEdgeKey(source, target, relationshipType, isExternal);

        if (!edgesMap.has(key)) {
            edgesMap.set(key, {
                source,
                target,
                relationshipType,
                isExternal,
                confidence: typeof rel.confidence === "number" ? rel.confidence : 1.0,
                evidence: rel.evidence ? String(rel.evidence) : "",
                line: typeof rel.line === "number" ? rel.line : null
            });
        }
    }

    const nodes = Array.from(nodesMap.values()).sort((a, b) => a.id.localeCompare(b.id));
    const edges = Array.from(edgesMap.values()).sort((a, b) =>
        a.source.localeCompare(b.source) ||
        a.target.localeCompare(b.target) ||
        a.relationshipType.localeCompare(b.relationshipType)
    );

    return {
        repositoryId: repositoryId ? String(repositoryId) : null,
        indexVersion: indexVersion ?? null,
        analysisType: "static",
        edgeDirection: "source_depends_on_target",
        nodes,
        edges,
        stats: {
            nodeCount: nodes.length,
            internalNodeCount: nodes.filter((n) => !n.isExternal).length,
            externalNodeCount: nodes.filter((n) => n.isExternal).length,
            edgeCount: edges.length
        }
    };
};

/**
 * Tarjan's Strongly Connected Components algorithm for deterministic cycle detection.
 * - Reports SCCs with size > 1 (multi-node cycles) and self-loops (u -> u).
 * - Ignores isolated nodes, acyclic chains, and ordinary shared dependencies.
 * Time: O(V + E), Space: O(V + E)
 */
const detectCircularDependencies = (graph) => {
    const nodes = graph?.nodes || [];
    const edges = graph?.edges || [];

    const adj = new Map();
    const selfLoops = new Set();
    for (const node of nodes) {
        adj.set(node.id, new Set());
    }
    for (const edge of edges) {
        if (edge.isExternal) continue;
        if (!adj.has(edge.source)) adj.set(edge.source, new Set());
        if (!adj.has(edge.target)) adj.set(edge.target, new Set());
        adj.get(edge.source).add(edge.target);
        if (edge.source === edge.target) {
            selfLoops.add(edge.source);
        }
    }

    let nextIndex = 0;
    const indices = new Map();
    const lowlink = new Map();
    const onStack = new Set();
    const stack = [];
    const sccs = [];

    const sortedNodeIds = Array.from(adj.keys()).sort((a, b) => a.localeCompare(b));

    const strongConnect = (v) => {
        indices.set(v, nextIndex);
        lowlink.set(v, nextIndex);
        nextIndex += 1;
        stack.push(v);
        onStack.add(v);

        const neighbors = Array.from(adj.get(v) || []).sort((a, b) => a.localeCompare(b));
        for (const w of neighbors) {
            if (!indices.has(w)) {
                strongConnect(w);
                lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
            } else if (onStack.has(w)) {
                lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
            }
        }

        if (lowlink.get(v) === indices.get(v)) {
            const component = [];
            while (true) {
                const w = stack.pop();
                onStack.delete(w);
                component.push(w);
                if (w === v) break;
            }
            component.sort((a, b) => a.localeCompare(b));
            if (component.length > 1 || (component.length === 1 && selfLoops.has(component[0]))) {
                sccs.push(component);
            }
        }
    };

    for (const id of sortedNodeIds) {
        if (!indices.has(id)) {
            strongConnect(id);
        }
    }

    sccs.sort((a, b) => a[0].localeCompare(b[0]) || a.length - b.length);

    const cycles = sccs.map((members, idx) => {
        const memberSet = new Set(members);
        const cycleEdges = edges
            .filter((e) => !e.isExternal && memberSet.has(e.source) && memberSet.has(e.target))
            .map((e) => ({
                source: e.source,
                target: e.target,
                relationshipType: e.relationshipType,
                line: e.line ?? null,
                evidence: e.evidence || ""
            }));
        return {
            cycleId: `cycle-${idx + 1}`,
            isSelfLoop: members.length === 1,
            size: members.length,
            members,
            edges: cycleEdges
        };
    });

    return {
        analysisType: "static",
        algorithm: "tarjan_scc",
        hasCycles: cycles.length > 0,
        cycleCount: cycles.length,
        affectedNodeCount: new Set(cycles.flatMap((c) => c.members)).size,
        cycles
    };
};

/**
 * Reverse BFS traversal over the transposed dependency graph.
 * Convention: if `A -> B` (`A` depends on `B`), then `A` is a dependent of `B`.
 * Returns STATIC POTENTIAL impact only (never runtime-guaranteed breakage).
 * Time: O(V + E), Space: O(V + E)
 */
const analyzeReverseImpact = (graph, targetPath, { maxDepth = 10, maxResults = 100 } = {}) => {
    const normalizedTarget = normalizePath(targetPath);
    const nodeSet = new Set((graph?.nodes || []).map((n) => n.id));
    const emptyLayers = { route: [], controller: [], service: [], model: [], middleware: [], module: [] };

    if (!normalizedTarget || !nodeSet.has(normalizedTarget)) {
        return {
            found: false,
            target: normalizedTarget,
            targetLayer: normalizedTarget ? classifyLayer(normalizedTarget) : null,
            analysisType: "static_potential_impact",
            disclaimer: "Static potential impact derived from extracted source relationships — not confirmed runtime breakage.",
            edgeDirection: "reverse_source_depends_on_target",
            directDependents: [],
            transitiveDependents: [],
            affectedFiles: [],
            affectedByLayer: emptyLayers,
            totalAffectedCount: 0,
            truncated: false,
            summary: {
                directCount: 0,
                transitiveCount: 0,
                totalAffectedCount: 0,
                affectedRouteCount: 0,
                affectedControllerCount: 0,
                affectedServiceCount: 0,
                affectedModelCount: 0,
                truncated: false
            }
        };
    }

    const reverseAdj = new Map();
    for (const edge of graph?.edges || []) {
        if (!reverseAdj.has(edge.target)) reverseAdj.set(edge.target, []);
        reverseAdj.get(edge.target).push({
            dependent: edge.source,
            relationshipType: edge.relationshipType,
            evidence: edge.evidence || "",
            line: typeof edge.line === "number" ? edge.line : null,
            confidence: typeof edge.confidence === "number" ? edge.confidence : 1.0
        });
    }

    for (const list of reverseAdj.values()) {
        list.sort((a, b) => a.dependent.localeCompare(b.dependent) || a.relationshipType.localeCompare(b.relationshipType));
    }

    const visited = new Map([[normalizedTarget, 0]]);
    const queue = [{ id: normalizedTarget, depth: 0, path: [normalizedTarget], edges: [] }];
    const directDependents = [];
    const transitiveDependents = [];

    while (queue.length > 0) {
        const current = queue.shift();
        if (current.depth >= maxDepth) continue;

        const neighbors = reverseAdj.get(current.id) || [];
        for (const rel of neighbors) {
            if (visited.has(rel.dependent)) continue;
            const nextDepth = current.depth + 1;
            visited.set(rel.dependent, nextDepth);
            const nextPath = [...current.path, rel.dependent];
            const hopEdge = {
                source: rel.dependent,
                target: current.id,
                relationshipType: rel.relationshipType,
                evidence: rel.evidence,
                line: rel.line,
                confidence: rel.confidence
            };
            const nextEdges = [...current.edges, hopEdge];
            const layer = classifyLayer(rel.dependent);
            const entry = {
                path: rel.dependent,
                depth: nextDepth,
                via: current.id,
                relationshipType: rel.relationshipType,
                layer,
                evidence: rel.evidence,
                evidenceLine: rel.line,
                confidence: rel.confidence,
                classification: nextDepth === 1 ? "direct_static_dependency" : "transitive_static_dependency",
                impactPath: nextPath,
                pathEdges: nextEdges
            };
            if (nextDepth === 1) directDependents.push(entry);
            else transitiveDependents.push(entry);
            queue.push({ id: rel.dependent, depth: nextDepth, path: nextPath, edges: nextEdges });
        }
    }

    directDependents.sort((a, b) => a.path.localeCompare(b.path));
    transitiveDependents.sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path));

    const allDependents = [...directDependents, ...transitiveDependents];
    const truncated = allDependents.length > maxResults;
    const bounded = truncated ? allDependents.slice(0, maxResults) : allDependents;

    const affectedByLayer = { route: [], controller: [], service: [], model: [], middleware: [], module: [] };
    for (const item of allDependents) {
        const key = affectedByLayer[item.layer] ? item.layer : "module";
        affectedByLayer[key].push(item.path);
    }

    const affectedFiles = bounded.map((item) => item.path);

    return {
        found: true,
        target: normalizedTarget,
        targetLayer: classifyLayer(normalizedTarget),
        analysisType: "static_potential_impact",
        disclaimer: "Static potential impact derived from extracted source relationships — not confirmed runtime breakage.",
        edgeDirection: "reverse_source_depends_on_target",
        maxDepth,
        directDependents: bounded.filter((d) => d.depth === 1),
        transitiveDependents: bounded.filter((d) => d.depth > 1),
        affectedFiles,
        affectedByLayer,
        totalAffectedCount: allDependents.length,
        truncated,
        summary: {
            directCount: directDependents.length,
            transitiveCount: transitiveDependents.length,
            totalAffectedCount: allDependents.length,
            affectedRouteCount: affectedByLayer.route.length,
            affectedControllerCount: affectedByLayer.controller.length,
            affectedServiceCount: affectedByLayer.service.length,
            affectedModelCount: affectedByLayer.model.length,
            truncated
        }
    };
};

/**
 * Deterministic structural diff between two static dependency graphs of the SAME repository.
 * Time: O(V + E log E), Space: O(V + E)
 */
const diffArchitectureSnapshots = ({ baseGraph, targetGraph, baseVersion, targetVersion }) => {
    if (
        baseGraph?.repositoryId &&
        targetGraph?.repositoryId &&
        baseGraph.repositoryId !== targetGraph.repositoryId
    ) {
        throw new Error("Cannot diff architecture snapshots from different repositories");
    }

    const baseNodeIds = new Set((baseGraph?.nodes || []).map((n) => n.id));
    const targetNodeIds = new Set((targetGraph?.nodes || []).map((n) => n.id));

    const addedNodes = Array.from(targetNodeIds).filter((id) => !baseNodeIds.has(id)).sort();
    const removedNodes = Array.from(baseNodeIds).filter((id) => !targetNodeIds.has(id)).sort();

    const baseEdgeMap = new Map(
        (baseGraph?.edges || []).map((e) => [getEdgeKey(e.source, e.target, e.relationshipType, e.isExternal), e])
    );
    const targetEdgeMap = new Map(
        (targetGraph?.edges || []).map((e) => [getEdgeKey(e.source, e.target, e.relationshipType, e.isExternal), e])
    );

    const addedEdges = [];
    for (const [k, edge] of targetEdgeMap.entries()) {
        if (!baseEdgeMap.has(k)) addedEdges.push(edge);
    }
    const removedEdges = [];
    for (const [k, edge] of baseEdgeMap.entries()) {
        if (!targetEdgeMap.has(k)) removedEdges.push(edge);
    }

    const sortEdges = (arr) =>
        arr.sort((a, b) =>
            a.source.localeCompare(b.source) ||
            a.target.localeCompare(b.target) ||
            a.relationshipType.localeCompare(b.relationshipType)
        );
    sortEdges(addedEdges);
    sortEdges(removedEdges);

    // Detect relationship-type changes between the same (source, target) pair
    const pairTypes = (edges) => {
        const map = new Map();
        for (const e of edges) {
            const pk = `${e.source}\0${e.target}`;
            if (!map.has(pk)) map.set(pk, new Set());
            map.get(pk).add(e.relationshipType);
        }
        return map;
    };
    const basePairs = pairTypes(baseGraph?.edges || []);
    const targetPairs = pairTypes(targetGraph?.edges || []);
    const changedRelationships = [];
    for (const [pk, bTypes] of basePairs.entries()) {
        if (!targetPairs.has(pk)) continue;
        const tTypes = targetPairs.get(pk);
        const bList = Array.from(bTypes).sort();
        const tList = Array.from(tTypes).sort();
        if (bList.join(",") !== tList.join(",")) {
            const [source, target] = pk.split("\0");
            changedRelationships.push({ source, target, fromTypes: bList, toTypes: tList });
        }
    }
    changedRelationships.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target));

    const hasChanges =
        addedNodes.length > 0 ||
        removedNodes.length > 0 ||
        addedEdges.length > 0 ||
        removedEdges.length > 0 ||
        changedRelationships.length > 0;

    // Grounded structural change impact summary (zero speculative claims)
    const touchedNodes = new Set([...addedNodes, ...removedNodes]);
    for (const e of [...addedEdges, ...removedEdges]) {
        touchedNodes.add(e.source);
        touchedNodes.add(e.target);
    }
    for (const c of changedRelationships) {
        touchedNodes.add(c.source);
        touchedNodes.add(c.target);
    }
    const affectedNodes = Array.from(touchedNodes).sort();
    const affectedByLayer = { route: [], controller: [], service: [], model: [], middleware: [], module: [] };
    for (const nodePath of affectedNodes) {
        const layer = classifyLayer(nodePath);
        const key = affectedByLayer[layer] ? layer : "module";
        affectedByLayer[key].push(nodePath);
    }

    const explanations = [];
    for (const nodePath of addedNodes.slice(0, 10)) {
        explanations.push(`Added file node ${nodePath} (${classifyLayer(nodePath)}) in snapshot v${targetVersion}.`);
    }
    for (const nodePath of removedNodes.slice(0, 10)) {
        explanations.push(`Removed file node ${nodePath} (${classifyLayer(nodePath)}) between v${baseVersion} and v${targetVersion}.`);
    }
    for (const change of changedRelationships.slice(0, 15)) {
        const addedTypes = change.toTypes.filter((t) => !change.fromTypes.includes(t));
        const removedTypes = change.fromTypes.filter((t) => !change.toTypes.includes(t));
        const parts = [];
        if (addedTypes.length) parts.push(`added ${addedTypes.join(", ")}`);
        if (removedTypes.length) parts.push(`removed ${removedTypes.join(", ")}`);
        explanations.push(`Relationship ${change.source} -> ${change.target}: ${parts.join("; ")}.`);
    }

    return {
        repositoryId: baseGraph?.repositoryId || targetGraph?.repositoryId || null,
        baseVersion,
        targetVersion,
        analysisType: "static_snapshot_diff",
        hasChanges,
        summary: {
            addedNodeCount: addedNodes.length,
            removedNodeCount: removedNodes.length,
            addedEdgeCount: addedEdges.length,
            removedEdgeCount: removedEdges.length,
            changedRelationshipCount: changedRelationships.length,
            affectedNodeCount: affectedNodes.length
        },
        addedNodes,
        removedNodes,
        addedEdges,
        removedEdges,
        changedRelationships,
        changeImpact: {
            affectedNodes,
            affectedByLayer,
            explanations
        }
    };
};

module.exports = {
    buildStaticDependencyGraph,
    detectCircularDependencies,
    analyzeReverseImpact,
    diffArchitectureSnapshots
};
