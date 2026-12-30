/**
 * Phase 5: Deterministic Git Diff Intelligence & Evidence-Grounded Change Review.
 *
 * Stateless static analyzer that parses unified Git diffs, maps changed regions
 * to CodeSymbol records, reuses Phase 4 analyzeReverseImpact() for blast radius,
 * discovers tests via static dependency evidence (separately labeled from naming
 * conventions), and emits structured engineering risks with explicit limitations.
 *
 * Never executes arbitrary code, never modifies repository files, and never
 * fabricates structural relationships or runtime guarantees.
 */

const { analyzeReverseImpact } = require("../graph/staticGraphAnalyzer");
const { classifyLayer } = require("../graph/staticFlowAnalyzer");

const MAX_DIFF_BYTES = 250 * 1024;
const MAX_DIFF_FILES = 50;

const normalizePath = (p) => {
    const cleaned = String(p || "").trim().replace(/\\/g, "/");
    if (!cleaned || cleaned === "/dev/null") return null;
    return cleaned.replace(/^[ab]\//, "").replace(/^\/+/, "");
};

const isTestFilePath = (filePath = "") => {
    const p = String(filePath || "").toLowerCase();
    return /(?:^|\/)(?:tests?|__tests__|spec)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(p);
};

const getBaseStem = (filePath = "") => {
    const base = String(filePath || "").split("/").pop() || "";
    return base
        .replace(/\.(?:test|spec)\.[cm]?[jt]sx?$/i, "")
        .replace(/\.[cm]?[jt]sx?$/i, "")
        .toLowerCase();
};

/**
 * Parses a unified Git diff into structured file entries and changed line ranges.
 * Supports modified, added, deleted, and renamed files.
 */
const parseUnifiedDiff = (rawDiff, { maxBytes = MAX_DIFF_BYTES, maxFiles = MAX_DIFF_FILES } = {}) => {
    if (typeof rawDiff !== "string" || !rawDiff.trim()) {
        const err = new Error("Diff text is required and must be a non-empty unified Git diff.");
        err.code = "INVALID_DIFF";
        err.statusCode = 400;
        throw err;
    }

    const byteLength = Buffer.byteLength(rawDiff, "utf8");
    if (byteLength > maxBytes) {
        const err = new Error(`Diff exceeds maximum allowed size of ${maxBytes} bytes.`);
        err.code = "DIFF_TOO_LARGE";
        err.statusCode = 413;
        throw err;
    }

    const lines = rawDiff.replace(/\r\n/g, "\n").split("\n");
    const files = [];
    let current = null;
    let currentOldLine = 0;
    let currentNewLine = 0;
    let inHunk = false;

    const finalizeCurrent = () => {
        if (!current) return;
        const targetPath = current.newPath || current.oldPath;
        if (targetPath) {
            files.push({
                path: targetPath,
                oldPath: current.oldPath && current.oldPath !== targetPath ? current.oldPath : null,
                changeType: current.changeType,
                additions: current.additions,
                deletions: current.deletions,
                oldRanges: current.oldRanges,
                newRanges: current.newRanges,
                hunkCount: current.hunkCount
            });
        }
        current = null;
        inHunk = false;
    };

    const startFile = (oldPath = null, newPath = null) => {
        finalizeCurrent();
        if (files.length >= maxFiles) {
            const err = new Error(`Diff exceeds maximum supported file count (${maxFiles}).`);
            err.code = "DIFF_TOO_MANY_FILES";
            err.statusCode = 413;
            throw err;
        }
        current = {
            oldPath,
            newPath,
            changeType: "modified",
            additions: 0,
            deletions: 0,
            oldRanges: [],
            newRanges: [],
            hunkCount: 0
        };
        inHunk = false;
    };

    for (const line of lines) {
        if (line.startsWith("diff --git ")) {
            const m = line.match(/^diff --git\s+a\/(.+?)\s+b\/(.+)$/);
            startFile(m ? normalizePath(m[1]) : null, m ? normalizePath(m[2]) : null);
            continue;
        }

        if (!current && line.startsWith("--- ")) {
            const oldP = normalizePath(line.slice(4).trim());
            startFile(oldP, null);
            continue;
        }

        if (!current) continue;

        if (line.startsWith("new file mode")) {
            current.changeType = "added";
            continue;
        }
        if (line.startsWith("deleted file mode")) {
            current.changeType = "deleted";
            continue;
        }
        if (line.startsWith("rename from ")) {
            current.oldPath = normalizePath(line.slice("rename from ".length));
            current.changeType = "renamed";
            continue;
        }
        if (line.startsWith("rename to ")) {
            current.newPath = normalizePath(line.slice("rename to ".length));
            current.changeType = "renamed";
            continue;
        }
        if (line.startsWith("--- ")) {
            const raw = line.slice(4).trim();
            if (raw === "/dev/null") {
                current.changeType = "added";
                current.oldPath = null;
            } else {
                current.oldPath = normalizePath(raw);
            }
            continue;
        }
        if (line.startsWith("+++ ")) {
            const raw = line.slice(4).trim();
            if (raw === "/dev/null") {
                current.changeType = "deleted";
                current.newPath = null;
            } else {
                current.newPath = normalizePath(raw);
            }
            continue;
        }

        const hunkMatch = line.match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/);
        if (hunkMatch) {
            const oldStart = Number(hunkMatch[1]);
            const oldCount = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
            const newStart = Number(hunkMatch[3]);
            const newCount = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;

            if (oldCount > 0) {
                current.oldRanges.push({ startLine: oldStart, endLine: oldStart + oldCount - 1 });
            }
            if (newCount > 0) {
                current.newRanges.push({ startLine: newStart, endLine: newStart + newCount - 1 });
            }
            current.hunkCount += 1;
            currentOldLine = oldStart;
            currentNewLine = newStart;
            inHunk = true;
            continue;
        }

        if (inHunk) {
            if (line.startsWith("+") && !line.startsWith("+++")) {
                current.additions += 1;
                currentNewLine += 1;
            } else if (line.startsWith("-") && !line.startsWith("---")) {
                current.deletions += 1;
                currentOldLine += 1;
            } else if (line.startsWith(" ")) {
                currentOldLine += 1;
                currentNewLine += 1;
            } else if (line.startsWith("\\ No newline")) {
                // ignore marker
            }
        }
    }

    finalizeCurrent();

    if (files.length === 0) {
        const err = new Error("No valid unified diff file headers were found.");
        err.code = "MALFORMED_DIFF";
        err.statusCode = 400;
        throw err;
    }

    // Ensure consistent changeType for deleted/renamed files
    for (const f of files) {
        if (f.oldPath && f.oldPath !== f.path && f.changeType === "modified") {
            f.changeType = "renamed";
        }
    }

    return files;
};

const rangesOverlap = (aStart, aEnd, bStart, bEnd) => aStart <= bEnd && bStart <= aEnd;

/**
 * Matches changed diff line ranges against CodeSymbol spans for a single file.
 */
const matchChangedSymbols = (fileDiff, fileSymbols = []) => {
    const ranges = fileDiff.changeType === "deleted"
        ? fileDiff.oldRanges
        : (fileDiff.newRanges.length > 0 ? fileDiff.newRanges : fileDiff.oldRanges);

    if (ranges.length === 0 || fileSymbols.length === 0) return [];

    const matched = [];
    for (const sym of fileSymbols) {
        const sStart = Number(sym.startLine) || 1;
        const sEnd = Number(sym.endLine) || sStart;
        const overlaps = ranges.some((r) => rangesOverlap(r.startLine, r.endLine, sStart, sEnd));
        if (overlaps) {
            matched.push({
                name: sym.name,
                type: sym.type || "function",
                startLine: sStart,
                endLine: sEnd,
                exported: Boolean(sym.exported)
            });
        }
    }
    return matched.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));
};

/**
 * Evidence-based test discovery:
 * 1. Direct/transitive static dependency from test file -> changed file (`dependency_evidence`)
 * 2. Naming convention match (`convention_match`, clearly labeled lower confidence)
 */
const discoverRelevantTests = (changedPath, impact, allTestPaths = []) => {
    const results = new Map();

    // 1. Static dependency evidence (strongest)
    const allDependents = [...(impact?.directDependents || []), ...(impact?.transitiveDependents || [])];
    for (const dep of allDependents) {
        if (!isTestFilePath(dep.path)) continue;
        results.set(dep.path, {
            path: dep.path,
            classification: "dependency_evidence",
            confidence: dep.depth === 1 ? 0.9 : 0.75,
            reason: dep.depth === 1
                ? `Test directly depends on ${changedPath} (${dep.relationshipType}${dep.evidence ? `: ${dep.evidence}` : ""})`
                : `Test transitively depends on ${changedPath} (depth ${dep.depth} via ${dep.via})`,
            evidence: dep.evidence || "",
            evidenceLine: dep.evidenceLine ?? null,
            impactPath: dep.impactPath || []
        });
    }

    // 2. If the changed file itself is a test file
    if (isTestFilePath(changedPath) && !results.has(changedPath)) {
        results.set(changedPath, {
            path: changedPath,
            classification: "direct_change",
            confidence: 1.0,
            reason: "Test file itself is modified in this diff.",
            evidence: "",
            evidenceLine: null,
            impactPath: [changedPath]
        });
    }

    // 3. Naming convention match (lower confidence, clearly separated from static dependency evidence)
    const stem = getBaseStem(changedPath);
    if (stem && stem.length >= 3 && !["index", "app", "server", "utils", "config", "helper", "types"].includes(stem)) {
        for (const testPath of allTestPaths) {
            if (results.has(testPath)) continue;
            if (getBaseStem(testPath) === stem) {
                results.set(testPath, {
                    path: testPath,
                    classification: "convention_match",
                    confidence: 0.55,
                    reason: `Filename stem "${stem}" matches changed file (no static import edge found; verify manually).`,
                    evidence: "",
                    evidenceLine: null,
                    impactPath: []
                });
            }
        }
    }

    return Array.from(results.values()).sort(
        (a, b) => b.confidence - a.confidence || a.path.localeCompare(b.path)
    );
};

/**
 * Full stateless Phase 5 change review analysis.
 * Reuses Phase 4 analyzeReverseImpact() directly — no duplicate graph engine.
 */
const analyzeChangeReview = ({
    repositoryId = null,
    indexVersion = null,
    rawDiff,
    graph,
    symbols = [],
    testPaths = [],
    maxDepth = 10
} = {}) => {
    const parsedFiles = parseUnifiedDiff(rawDiff);

    const symbolsByFile = new Map();
    for (const sym of symbols) {
        const fp = normalizePath(sym.filePath);
        if (!fp) continue;
        if (!symbolsByFile.has(fp)) symbolsByFile.set(fp, []);
        symbolsByFile.get(fp).push(sym);
    }

    const allKnownTestPaths = Array.from(
        new Set([
            ...testPaths.map(normalizePath).filter(Boolean),
            ...(graph?.nodes || []).map((n) => n.path).filter((p) => p && isTestFilePath(p))
        ])
    ).sort();

    const changedFiles = [];
    const potentialImpactFiles = new Set();
    const potentialLayers = { route: new Set(), controller: new Set(), service: new Set(), model: new Set(), middleware: new Set(), module: new Set() };
    const testRecsMap = new Map();
    const architecturalRisks = [];

    for (const fileDiff of parsedFiles) {
        const lookupPath = fileDiff.oldPath || fileDiff.path;
        const fileSymbols = symbolsByFile.get(fileDiff.path) || symbolsByFile.get(lookupPath) || [];
        const changedSymbols = matchChangedSymbols(fileDiff, fileSymbols);

        // Reuse Phase 4 reverse impact engine against snapshot graph
        const impactTarget = (graph?.nodes || []).some((n) => n.id === fileDiff.path)
            ? fileDiff.path
            : (fileDiff.oldPath && (graph?.nodes || []).some((n) => n.id === fileDiff.oldPath) ? fileDiff.oldPath : fileDiff.path);
        const impact = analyzeReverseImpact(graph, impactTarget, { maxDepth });

        for (const af of impact.affectedFiles || []) {
            potentialImpactFiles.add(af);
            const l = classifyLayer(af);
            (potentialLayers[l] || potentialLayers.module).add(af);
        }

        const relevantTests = discoverRelevantTests(fileDiff.path, impact, allKnownTestPaths);
        for (const t of relevantTests) {
            const existing = testRecsMap.get(t.path);
            if (!existing || t.confidence > existing.confidence) {
                testRecsMap.set(t.path, t);
            }
        }

        const fileRisks = [];
        if (fileDiff.changeType === "deleted" && impact.totalAffectedCount > 0) {
            const risk = {
                severity: "high",
                code: "DELETED_DEPENDENCY",
                file: fileDiff.path,
                message: `Deleted file has ${impact.totalAffectedCount} static dependent(s) (${impact.summary.directCount} direct) in snapshot v${indexVersion ?? "?"}.`,
                evidence: (impact.directDependents || []).slice(0, 5).map((d) => `${d.path}:${d.evidenceLine || "?"} (${d.relationshipType})`)
            };
            fileRisks.push(risk);
            architecturalRisks.push(risk);
        } else if (impact.summary.directCount >= 5) {
            const risk = {
                severity: "medium",
                code: "HIGH_FAN_IN_MODULE",
                file: fileDiff.path,
                message: `Widely depended-on module: ${impact.summary.directCount} direct and ${impact.summary.transitiveCount} transitive static dependents.`,
                evidence: (impact.directDependents || []).slice(0, 5).map((d) => `${d.path}:${d.evidenceLine || "?"} (${d.relationshipType})`)
            };
            fileRisks.push(risk);
            architecturalRisks.push(risk);
        }

        if (impact.summary.affectedRouteCount > 0) {
            const risk = {
                severity: "medium",
                code: "POTENTIALLY_AFFECTED_ROUTES",
                file: fileDiff.path,
                message: `Change may statically affect ${impact.summary.affectedRouteCount} route file(s).`,
                evidence: (impact.affectedByLayer.route || []).slice(0, 5)
            };
            fileRisks.push(risk);
            architecturalRisks.push(risk);
        }

        // Symbol-level static call-site evidence (only confirmed AST/graph call edges)
        const symbolCallers = (impact.directDependents || [])
            .filter((d) => d.relationshipType === "calls" || d.relationshipType === "mounts_route" || d.relationshipType === "uses_model")
            .map((d) => ({
                callerFile: d.path,
                relationshipType: d.relationshipType,
                evidence: d.evidence || "",
                evidenceLine: d.evidenceLine ?? null,
                evidenceCategory: d.relationshipType === "calls" ? "direct_ast" : "static_inference"
            }));

        changedFiles.push({
            path: fileDiff.path,
            oldPath: fileDiff.oldPath,
            changeType: fileDiff.changeType,
            layer: classifyLayer(fileDiff.path),
            inSnapshot: impact.found,
            additions: fileDiff.additions,
            deletions: fileDiff.deletions,
            changedRanges: fileDiff.newRanges.length > 0 ? fileDiff.newRanges : fileDiff.oldRanges,
            changedSymbols,
            symbolCallers,
            directDependents: impact.directDependents,
            transitiveDependents: impact.transitiveDependents,
            impactSummary: impact.summary,
            relevantTests,
            risks: fileRisks
        });
    }

    const testRecommendations = Array.from(testRecsMap.values()).sort(
        (a, b) => b.confidence - a.confidence || a.path.localeCompare(b.path)
    );

    const overallRiskLevel = architecturalRisks.some((r) => r.severity === "high")
        ? "high"
        : architecturalRisks.some((r) => r.severity === "medium")
            ? "medium"
            : "low";

    return {
        repositoryId: repositoryId ? String(repositoryId) : null,
        indexVersion: indexVersion ?? null,
        analysisType: "static_change_review",
        aiAssisted: false,
        disclaimer: "Static change review derived from the provided Git diff and repository snapshot — not runtime execution or guaranteed breakage.",
        summary: {
            changedFileCount: changedFiles.length,
            addedCount: changedFiles.filter((f) => f.changeType === "added").length,
            modifiedCount: changedFiles.filter((f) => f.changeType === "modified").length,
            deletedCount: changedFiles.filter((f) => f.changeType === "deleted").length,
            renamedCount: changedFiles.filter((f) => f.changeType === "renamed").length,
            impactedFileCount: potentialImpactFiles.size,
            affectedRouteCount: potentialLayers.route.size,
            affectedControllerCount: potentialLayers.controller.size,
            affectedServiceCount: potentialLayers.service.size,
            affectedModelCount: potentialLayers.model.size,
            relevantTestCount: testRecommendations.length,
            overallRiskLevel
        },
        changedFiles,
        potentialImpact: {
            affectedFiles: Array.from(potentialImpactFiles).sort(),
            affectedByLayer: {
                route: Array.from(potentialLayers.route).sort(),
                controller: Array.from(potentialLayers.controller).sort(),
                service: Array.from(potentialLayers.service).sort(),
                model: Array.from(potentialLayers.model).sort(),
                middleware: Array.from(potentialLayers.middleware).sort(),
                module: Array.from(potentialLayers.module).sort()
            }
        },
        testRecommendations,
        architecturalRisks,
        limitations: [
            "Impact is static potential impact derived from extracted imports, calls, and route mounts in the selected snapshot.",
            "Convention-matched tests have no verified static import edge and should be confirmed manually.",
            "Added or uncommitted files not present in the selected snapshot cannot have pre-existing reverse dependents.",
            "Dynamic imports, reflection, and runtime-only behavior are not captured by static analysis."
        ]
    };
};

module.exports = {
    MAX_DIFF_BYTES,
    MAX_DIFF_FILES,
    parseUnifiedDiff,
    matchChangedSymbols,
    discoverRelevantTests,
    analyzeChangeReview
};
