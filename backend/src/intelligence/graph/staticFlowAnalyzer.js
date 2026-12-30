/**
 * Evidence-grounded static Route -> Controller -> Service -> Model flow analyzer.
 *
 * All traces are STATIC POTENTIAL FLOWS derived strictly from extracted source
 * evidence (mounts_route, calls, uses_model, and indexed route declarations).
 * Bare imports WITHOUT call evidence never produce flow edges.
 * Never claims runtime execution or fabricates intermediate nodes.
 */

const normalizePath = (p) => String(p || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");

const classifyLayer = (filePath = "") => {
    const p = normalizePath(filePath).toLowerCase();
    if (/(?:^|\/)(?:routes?|routers?)(?:\/|$)|\.(?:route|routes|router)\.[cm]?[jt]sx?$|routes?\.[cm]?[jt]sx?$/.test(p)) {
        return "route";
    }
    if (/(?:^|\/)controllers?(?:\/|$)|\.(?:controller|controllers)\.[cm]?[jt]sx?$|controller\.[cm]?[jt]sx?$/.test(p)) {
        return "controller";
    }
    if (/(?:^|\/)services?(?:\/|$)|\.(?:service|services)\.[cm]?[jt]sx?$|service\.[cm]?[jt]sx?$/.test(p)) {
        return "service";
    }
    if (/(?:^|\/)models?(?:\/|$)|\.(?:model|models)\.[cm]?[jt]sx?$|model\.[cm]?[jt]sx?$/.test(p)) {
        return "model";
    }
    if (/(?:^|\/)middlewares?(?:\/|$)|\.(?:middleware)\.[cm]?[jt]sx?$|middleware\.[cm]?[jt]sx?$/.test(p)) {
        return "middleware";
    }
    return "module";
};

const ROUTE_CALL_REGEX = /\b([A-Za-z_$][\w$]*)\.(get|post|put|patch|delete|all|use)\s*\(\s*(['"`])([^'"`]+)\3\s*,\s*([^;\n]+)/g;

/**
 * Extracts Express-style route registrations from indexed chunk text ONLY when
 * persisted `mounts_route` relationships are absent in the snapshot.
 * Skips non-route receivers (must match /router|app/i).
 */
const extractRoutesFromChunks = (chunks = []) => {
    const discovered = [];
    const seen = new Set();

    for (const chunk of chunks) {
        const filePath = normalizePath(chunk.filePath);
        const rawText = chunk.content ?? chunk.text ?? "";
        if (!filePath || !rawText) continue;
        if (classifyLayer(filePath) !== "route") continue;

        const baseLine = Number(chunk.startLine) || 1;
        const text = String(rawText);
        let match;
        ROUTE_CALL_REGEX.lastIndex = 0;

        while ((match = ROUTE_CALL_REGEX.exec(text)) !== null) {
            const receiver = match[1];
            const method = match[2].toUpperCase();
            const routePath = match[4];
            const rawArgs = match[5].trim();

            if (!/router|app/i.test(receiver)) continue;

            // Skip bare middleware mount without a path-like route string
            if (!routePath.startsWith("/")) continue;

            const prefix = text.slice(0, match.index);
            const lineOffset = (prefix.match(/\n/g) || []).length;
            const line = baseLine + lineOffset;

            // Extract handler token from the last meaningful identifier/member arg
            const argParts = rawArgs
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);

            // Find the last non-inline handler token (e.g. controller.getItem or getItem)
            let handlerToken = "";
            let isInline = false;
            for (let i = argParts.length - 1; i >= 0; i -= 1) {
                const candidate = argParts[i].replace(/\)\s*$/, "").trim();
                if (/^(?:async\s*)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.test(candidate)) {
                    isInline = true;
                    continue;
                }
                const memberMatch = candidate.match(/^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)$/);
                if (memberMatch) {
                    handlerToken = memberMatch[1];
                    isInline = false;
                    break;
                }
            }

            const key = `${filePath}\0${method}\0${routePath}\0${handlerToken}\0${line}`;
            if (seen.has(key)) continue;
            seen.add(key);

            discovered.push({
                sourceFilePath: filePath,
                method,
                routePath,
                handlerToken,
                isInline,
                line,
                evidence: `${receiver}.${method.toLowerCase()}("${routePath}", ${handlerToken || "inline"}) at line ${line}`,
                origin: "chunk_static_scan"
            });
        }
    }

    return discovered;
};

/**
 * Parses a persisted `mounts_route` relationship into a normalized route entry.
 */
const parsePersistedMountRoute = (rel) => {
    const sourceFilePath = normalizePath(rel.sourceFilePath);
    const rawTarget = String(rel.targetModule || "").trim();
    // Format produced by analysis.service.js: "GET /path -> handler" or just "/path"
    // Use dotAll (/s) so multiline inline handlers still parse cleanly.
    const m = rawTarget.match(/^(GET|POST|PUT|PATCH|DELETE|ALL|USE)\s+(\S+)(?:\s*->\s*(.+))?$/is);
    const method = m ? m[1].toUpperCase() : "USE";
    const routePath = m ? m[2] : rawTarget.split(/\r?\n/)[0].slice(0, 120);
    const rawHandler = m && m[3] ? m[3].trim() : "";
    const isInline = /^(?:async\s*)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.test(rawHandler);
    const handlerToken = isInline ? "" : rawHandler.split(/\r?\n/)[0].slice(0, 120);

    return {
        sourceFilePath,
        method,
        routePath,
        handlerToken,
        targetFilePath: rel.targetFilePath ? normalizePath(rel.targetFilePath) : null,
        isInline,
        line: typeof rel.line === "number" ? rel.line : null,
        evidence: rel.evidence
            ? String(rel.evidence).split(/\r?\n/)[0].slice(0, 180)
            : `${method} ${routePath} -> ${isInline ? "inline" : (handlerToken || "handler")}`,
        confidence: typeof rel.confidence === "number" ? rel.confidence : 0.9,
        origin: "persisted_relationship"
    };
};

/**
 * Builds deterministic static Route -> Controller -> Service -> Model flow traces.
 *
 * Time: O(R * (V + E)) bounded by maxDepth per route.
 * Space: O(V + E + S).
 */
const analyzeStaticRequestFlows = ({
    repositoryId = null,
    indexVersion = null,
    files = [],
    symbols = [],
    relationships = [],
    chunks = [],
    routeFilter = "",
    maxDepth = 5
} = {}) => {
    const boundedDepth = Math.min(10, Math.max(1, Number(maxDepth) || 5));
    const fileMap = new Map();
    for (const f of files) {
        const p = normalizePath(f.path);
        if (p) fileMap.set(p, { path: p, layer: classifyLayer(p), language: f.language || null, category: f.category || null });
    }

    // Index symbols by file and bare name for grounded resolution & ambiguity detection
    const symbolsByFile = new Map();
    const symbolsByBareName = new Map();
    const symbolById = new Map();

    for (const sym of symbols) {
        const fp = normalizePath(sym.filePath);
        const name = String(sym.name || "").trim();
        if (!fp || !name) continue;
        const bareName = name.includes(".") ? name.split(".").pop() : name;
        const record = {
            id: sym._id ? String(sym._id) : `${fp}:${name}`,
            filePath: fp,
            name,
            bareName,
            type: sym.type || "function",
            startLine: sym.startLine ?? null,
            endLine: sym.endLine ?? null,
            exported: Boolean(sym.exported)
        };
        if (sym._id) symbolById.set(String(sym._id), record);
        if (!symbolsByFile.has(fp)) symbolsByFile.set(fp, []);
        symbolsByFile.get(fp).push(record);
        if (!symbolsByBareName.has(bareName)) symbolsByBareName.set(bareName, []);
        symbolsByBareName.get(bareName).push(record);
    }

    // Index internal imports, calls, uses_model, and mounts_route
    const importsBySource = new Map();
    const flowCallsBySource = new Map();
    const persistedRoutes = [];

    for (const rel of relationships) {
        const src = normalizePath(rel.sourceFilePath);
        const tgt = rel.targetFilePath ? normalizePath(rel.targetFilePath) : null;
        if (!src) continue;

        if (rel.relationshipType === "imports" && !rel.isExternal && tgt) {
            if (!importsBySource.has(src)) importsBySource.set(src, new Set());
            importsBySource.get(src).add(tgt);
            continue;
        }

        if (rel.relationshipType === "mounts_route") {
            persistedRoutes.push(parsePersistedMountRoute(rel));
            continue;
        }

        if ((rel.relationshipType === "calls" || rel.relationshipType === "uses_model") && !rel.isExternal && tgt) {
            // Skip self-calls for cross-layer request flow tracing
            if (src === tgt) continue;
            if (!flowCallsBySource.has(src)) flowCallsBySource.set(src, []);
            const targetSym = rel.targetSymbolId ? symbolById.get(String(rel.targetSymbolId)) : null;
            flowCallsBySource.get(src).push({
                sourceFilePath: src,
                targetFilePath: tgt,
                targetModule: String(rel.targetModule || "").trim(),
                targetSymbolName: targetSym ? targetSym.name : String(rel.targetModule || "").trim() || null,
                targetSymbolType: targetSym ? targetSym.type : null,
                targetLine: targetSym ? targetSym.startLine : null,
                relationshipType: rel.relationshipType === "uses_model" || classifyLayer(tgt) === "model" ? "uses_model" : "calls",
                evidence: rel.evidence || `Static call to ${rel.targetModule || tgt}`,
                line: typeof rel.line === "number" ? rel.line : null,
                confidence: typeof rel.confidence === "number" ? rel.confidence : 0.85
            });
        }
    }

    // Sort outgoing call edges deterministically
    for (const list of flowCallsBySource.values()) {
        list.sort((a, b) =>
            a.targetFilePath.localeCompare(b.targetFilePath) ||
            (a.line || 0) - (b.line || 0) ||
            a.targetModule.localeCompare(b.targetModule)
        );
    }

    // Use persisted mounts_route edges first; fall back to chunk static scan only if none exist
    const rawRoutes = persistedRoutes.length > 0 ? persistedRoutes : extractRoutesFromChunks(chunks);

    const normalizedFilter = String(routeFilter || "").trim().toLowerCase();
    const filteredRoutes = normalizedFilter
        ? rawRoutes.filter(
            (r) =>
                r.routePath.toLowerCase().includes(normalizedFilter) ||
                `${r.method} ${r.routePath}`.toLowerCase().includes(normalizedFilter) ||
                r.sourceFilePath.toLowerCase().includes(normalizedFilter)
        )
        : rawRoutes;

    filteredRoutes.sort((a, b) =>
        a.sourceFilePath.localeCompare(b.sourceFilePath) ||
        a.routePath.localeCompare(b.routePath) ||
        a.method.localeCompare(b.method) ||
        (a.line || 0) - (b.line || 0)
    );

    const resolveHandler = (route) => {
        if (route.isInline && !route.handlerToken) {
            return { status: "inline", candidates: [], reason: "Inline route handler function" };
        }
        if (!route.handlerToken) {
            return { status: "unresolved", candidates: [], reason: "No handler identifier statically detected" };
        }

        // If persisted mounts_route already resolved a target file
        if (route.targetFilePath && fileMap.has(route.targetFilePath)) {
            const bare = route.handlerToken.includes(".") ? route.handlerToken.split(".").pop() : route.handlerToken;
            const fileSyms = symbolsByFile.get(route.targetFilePath) || [];
            const sym = fileSyms.find((s) => s.bareName === bare || s.name === route.handlerToken) || null;
            return {
                status: "confirmed",
                candidates: [{
                    filePath: route.targetFilePath,
                    symbolName: sym ? sym.name : bare,
                    symbolType: sym ? sym.type : "function",
                    line: sym ? sym.startLine : null
                }],
                reason: null
            };
        }

        const bareName = route.handlerToken.includes(".") ? route.handlerToken.split(".").pop() : route.handlerToken;
        const importedFiles = importsBySource.get(route.sourceFilePath) || new Set();

        // Check imported files first (strongest static evidence)
        const importedMatches = [];
        for (const impFile of importedFiles) {
            const syms = symbolsByFile.get(impFile) || [];
            for (const sym of syms) {
                if (sym.bareName === bareName || sym.name === route.handlerToken) {
                    importedMatches.push({
                        filePath: impFile,
                        symbolName: sym.name,
                        symbolType: sym.type,
                        line: sym.startLine
                    });
                }
            }
        }

        if (importedMatches.length === 1) {
            return { status: "confirmed", candidates: importedMatches, reason: null };
        }
        if (importedMatches.length > 1) {
            importedMatches.sort((a, b) => a.filePath.localeCompare(b.filePath) || (a.symbolName || "").localeCompare(b.symbolName || ""));
            return {
                status: "ambiguous",
                candidates: importedMatches,
                reason: `Multiple imported symbols named "${bareName}" match handler "${route.handlerToken}"`
            };
        }

        // Check local symbol inside the route file itself
        const localSyms = (symbolsByFile.get(route.sourceFilePath) || []).filter(
            (sym) => sym.bareName === bareName || sym.name === route.handlerToken
        );
        if (localSyms.length === 1) {
            return {
                status: "confirmed",
                candidates: [{
                    filePath: route.sourceFilePath,
                    symbolName: localSyms[0].name,
                    symbolType: localSyms[0].type,
                    line: localSyms[0].startLine
                }],
                reason: null
            };
        }

        // Check non-imported files only to report ambiguity honestly — never confirm without an import
        const globalMatches = (symbolsByBareName.get(bareName) || []).map((sym) => ({
            filePath: sym.filePath,
            symbolName: sym.name,
            symbolType: sym.type,
            line: sym.startLine
        }));
        if (globalMatches.length > 0) {
            return {
                status: "unresolved",
                candidates: globalMatches.slice(0, 5),
                reason: `Handler "${route.handlerToken}" is not directly resolved via an explicit import in ${route.sourceFilePath}`
            };
        }

        return {
            status: "unresolved",
            candidates: [],
            reason: `No symbol matching "${route.handlerToken}" found in indexed snapshot`
        };
    };

    const flows = filteredRoutes.map((route) => {
        const routeNodeId = `route:${route.method}:${route.routePath}:${route.sourceFilePath}:${route.line || 0}`;
        const nodesMap = new Map();
        const edges = [];
        const edgeKeys = new Set();

        const addNode = (id, node) => {
            if (!nodesMap.has(id)) nodesMap.set(id, { id, indexVersion, ...node });
        };

        const addEdge = (edge) => {
            const key = `${edge.source}\0${edge.target}\0${edge.relationshipType}\0${edge.evidenceLine || 0}`;
            if (edgeKeys.has(key)) return;
            edgeKeys.add(key);
            edges.push(edge);
        };

        addNode(routeNodeId, {
            filePath: route.sourceFilePath,
            symbolName: `${route.method} ${route.routePath}`,
            symbolType: "route",
            layer: "route",
            line: route.line
        });

        const resolution = resolveHandler(route);
        let maxLayerReached = "route";
        const unresolvedSegments = [];
        const ambiguousSegments = [];

        if (resolution.status === "inline") {
            return {
                id: routeNodeId,
                method: route.method,
                routePath: route.routePath,
                sourceFilePath: route.sourceFilePath,
                line: route.line,
                handler: "inline",
                status: "inline_handler",
                origin: route.origin,
                nodes: Array.from(nodesMap.values()),
                edges: [],
                unresolvedSegments: [],
                ambiguousSegments: []
            };
        }

        if (resolution.status === "unresolved") {
            const targetId = `unresolved:${route.handlerToken || "handler"}`;
            addNode(targetId, {
                filePath: null,
                symbolName: route.handlerToken || "unresolved",
                symbolType: "unresolved",
                layer: "unresolved",
                line: null
            });
            addEdge({
                source: routeNodeId,
                target: targetId,
                relationshipType: "mounts_route",
                evidenceFile: route.sourceFilePath,
                evidenceLine: route.line,
                evidence: route.evidence,
                classification: "unresolved",
                confidence: 0,
                unresolved: true,
                reason: resolution.reason
            });
            unresolvedSegments.push({
                from: routeNodeId,
                handler: route.handlerToken,
                reason: resolution.reason,
                possibleCandidates: resolution.candidates
            });

            return {
                id: routeNodeId,
                method: route.method,
                routePath: route.routePath,
                sourceFilePath: route.sourceFilePath,
                line: route.line,
                handler: route.handlerToken,
                status: "unresolved_handler",
                origin: route.origin,
                nodes: Array.from(nodesMap.values()),
                edges,
                unresolvedSegments,
                ambiguousSegments
            };
        }

        if (resolution.status === "ambiguous") {
            ambiguousSegments.push({
                from: routeNodeId,
                handler: route.handlerToken,
                reason: resolution.reason,
                candidates: resolution.candidates
            });
            for (const cand of resolution.candidates) {
                const candId = `file:${cand.filePath}`;
                addNode(candId, {
                    filePath: cand.filePath,
                    symbolName: cand.symbolName,
                    symbolType: cand.symbolType,
                    layer: classifyLayer(cand.filePath),
                    line: cand.line
                });
                addEdge({
                    source: routeNodeId,
                    target: candId,
                    relationshipType: "mounts_route",
                    evidenceFile: route.sourceFilePath,
                    evidenceLine: route.line,
                    evidence: route.evidence,
                    classification: "possible_static_relationship",
                    confidence: 0.5,
                    unresolved: false,
                    reason: resolution.reason
                });
            }
            return {
                id: routeNodeId,
                method: route.method,
                routePath: route.routePath,
                sourceFilePath: route.sourceFilePath,
                line: route.line,
                handler: route.handlerToken,
                status: "ambiguous_handler",
                origin: route.origin,
                nodes: Array.from(nodesMap.values()),
                edges,
                unresolvedSegments,
                ambiguousSegments
            };
        }

        // Confirmed handler -> BFS through static `calls` / `uses_model` edges only
        const handler = resolution.candidates[0];
        const handlerNodeId = `file:${handler.filePath}`;
        const handlerLayer = classifyLayer(handler.filePath);
        addNode(handlerNodeId, {
            filePath: handler.filePath,
            symbolName: handler.symbolName,
            symbolType: handler.symbolType,
            layer: handlerLayer,
            line: handler.line
        });
        addEdge({
            source: routeNodeId,
            target: handlerNodeId,
            relationshipType: "mounts_route",
            evidenceFile: route.sourceFilePath,
            evidenceLine: route.line,
            evidence: route.evidence,
            classification: "confirmed_static_relationship",
            confidence: route.confidence ?? 0.9,
            unresolved: false,
            reason: null
        });

        const layerRank = { route: 0, middleware: 1, controller: 2, module: 2, service: 3, model: 4 };
        if ((layerRank[handlerLayer] || 0) > (layerRank[maxLayerReached] || 0)) {
            maxLayerReached = handlerLayer;
        }

        const visitedFiles = new Set([handler.filePath]);
        const queue = [{ filePath: handler.filePath, depth: 1 }];

        while (queue.length > 0) {
            const current = queue.shift();
            if (current.depth >= boundedDepth) continue;

            const outgoing = flowCallsBySource.get(current.filePath) || [];
            for (const call of outgoing) {
                const targetLayer = classifyLayer(call.targetFilePath);
                const sourceNodeId = `file:${current.filePath}`;
                const targetNodeId = `file:${call.targetFilePath}`;

                addNode(targetNodeId, {
                    filePath: call.targetFilePath,
                    symbolName: call.targetSymbolName,
                    symbolType: call.targetSymbolType || "function",
                    layer: targetLayer,
                    line: call.targetLine
                });

                addEdge({
                    source: sourceNodeId,
                    target: targetNodeId,
                    relationshipType: call.relationshipType,
                    evidenceFile: call.sourceFilePath,
                    evidenceLine: call.line,
                    evidence: call.evidence,
                    classification: "confirmed_static_relationship",
                    confidence: call.confidence,
                    unresolved: false,
                    reason: null
                });

                if ((layerRank[targetLayer] || 0) > (layerRank[maxLayerReached] || 0)) {
                    maxLayerReached = targetLayer;
                }

                if (!visitedFiles.has(call.targetFilePath)) {
                    visitedFiles.add(call.targetFilePath);
                    queue.push({ filePath: call.targetFilePath, depth: current.depth + 1 });
                }
            }
        }

        const status =
            maxLayerReached === "model"
                ? "complete_to_model"
                : maxLayerReached === "service"
                    ? "partial_to_service"
                    : maxLayerReached === "controller"
                        ? "partial_to_controller"
                        : "partial_trace";

        return {
            id: routeNodeId,
            method: route.method,
            routePath: route.routePath,
            sourceFilePath: route.sourceFilePath,
            line: route.line,
            handler: route.handlerToken,
            status,
            origin: route.origin,
            nodes: Array.from(nodesMap.values()),
            edges,
            unresolvedSegments,
            ambiguousSegments
        };
    });

    const summary = {
        totalRoutes: flows.length,
        completeToModel: flows.filter((f) => f.status === "complete_to_model").length,
        partialToService: flows.filter((f) => f.status === "partial_to_service").length,
        partialToController: flows.filter((f) => f.status === "partial_to_controller").length,
        unresolvedHandlers: flows.filter((f) => f.status === "unresolved_handler").length,
        ambiguousHandlers: flows.filter((f) => f.status === "ambiguous_handler").length,
        inlineHandlers: flows.filter((f) => f.status === "inline_handler").length,
        routeSource: persistedRoutes.length > 0 ? "persisted_mounts_route" : (chunks.length > 0 ? "chunk_static_scan" : "none")
    };

    return {
        repositoryId: repositoryId ? String(repositoryId) : null,
        indexVersion: indexVersion ?? null,
        analysisType: "static_potential_flow",
        disclaimer: "Static analysis — potential request flow derived from source evidence, not runtime tracing.",
        maxDepth: boundedDepth,
        summary,
        routes: flows.map((f) => ({
            id: f.id,
            method: f.method,
            routePath: f.routePath,
            sourceFilePath: f.sourceFilePath,
            line: f.line,
            handler: f.handler,
            status: f.status
        })),
        flows
    };
};

module.exports = {
    classifyLayer,
    extractRoutesFromChunks,
    analyzeStaticRequestFlows
};
