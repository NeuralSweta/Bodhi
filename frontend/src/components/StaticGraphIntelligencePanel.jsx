import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
    AlertCircle,
    Activity,
    FileDiff,
    GitCompare,
    LoaderCircle,
    Radar,
    RefreshCw,
    Route,
    ShieldCheck,
} from "lucide-react";
import { architectureApi } from "../api/architectureApi.js";
import {
    extractApiErrorMessage,
    normalizeGraphNodes,
    summarizeChangeReviewReport,
    summarizeCycleReport,
    summarizeDiffReport,
    summarizeFlowReport,
    summarizeHealthReport,
    summarizeImpactReport,
    validateDiffInput,
    validateDiffVersions,
    validateImpactInput,
} from "../utils/architectureIntelligence.js";

const TABS = [
    { id: "flows", label: "Request flows", icon: Route },
    { id: "cycles", label: "Circular dependencies", icon: RefreshCw },
    { id: "impact", label: "Static impact", icon: Radar },
    { id: "diff", label: "Snapshot diff", icon: GitCompare },
    { id: "review", label: "Change review", icon: FileDiff },
    { id: "health", label: "Health", icon: Activity },
];

export default function StaticGraphIntelligencePanel({
    repositoryId,
    activeIndexVersion,
    activeTab: controlledTab,
    onTabChange,
    impactTarget: controlledImpactTarget,
    onImpactTargetChange,
}) {
    const [internalTab, setInternalTab] = useState("cycles");
    const activeTab = controlledTab ?? internalTab;
    const setActiveTab = onTabChange ?? setInternalTab;
    const [availableFiles, setAvailableFiles] = useState([]);

    // Circular dependencies state
    const [cycleRelType, setCycleRelType] = useState("imports");
    const [cyclesLoading, setCyclesLoading] = useState(false);
    const [cyclesError, setCyclesError] = useState("");
    const [cyclesData, setCyclesData] = useState(null);

    // Impact analysis state
    const [internalImpactTarget, setInternalImpactTarget] = useState("");
    const impactTarget = controlledImpactTarget ?? internalImpactTarget;
    const setImpactTarget = onImpactTargetChange ?? setInternalImpactTarget;
    const [impactMaxDepth, setImpactMaxDepth] = useState(10);
    const [impactLoading, setImpactLoading] = useState(false);
    const [impactError, setImpactError] = useState("");
    const [impactData, setImpactData] = useState(null);

    // Snapshot diff state
    const [baseVersion, setBaseVersion] = useState(activeIndexVersion ? String(activeIndexVersion) : "");
    const [targetVersion, setTargetVersion] = useState(activeIndexVersion ? String(activeIndexVersion) : "");
    const [diffLoading, setDiffLoading] = useState(false);
    const [diffError, setDiffError] = useState("");
    const [diffData, setDiffData] = useState(null);

    // Static request flows state
    const [flowRouteFilter, setFlowRouteFilter] = useState("");
    const [flowsLoading, setFlowsLoading] = useState(false);
    const [flowsError, setFlowsError] = useState("");
    const [flowsData, setFlowsData] = useState(null);
    const [selectedFlowId, setSelectedFlowId] = useState("");
    const [selectedFlowNode, setSelectedFlowNode] = useState(null);

    // Phase 5 Change review state
    const [reviewDiffText, setReviewDiffText] = useState("");
    const [reviewLoading, setReviewLoading] = useState(false);
    const [reviewError, setReviewError] = useState("");
    const [reviewData, setReviewData] = useState(null);

    // Phase 6 Architectural health state
    const [healthLoading, setHealthLoading] = useState(false);
    const [healthError, setHealthError] = useState("");
    const [healthData, setHealthData] = useState(null);

    // Load available internal files from the real static graph endpoint
    useEffect(() => {
        let cancelled = false;
        if (!repositoryId) return undefined;

        architectureApi
            .getStaticGraph(repositoryId, {
                indexVersion: activeIndexVersion || undefined,
                includeExternal: false,
            })
            .then((res) => {
                if (!cancelled) {
                    const files = normalizeGraphNodes(res.data?.data);
                    setAvailableFiles(files);
                }
            })
            .catch(() => {
                if (!cancelled) setAvailableFiles([]);
            });

        return () => {
            cancelled = true;
        };
    }, [repositoryId, activeIndexVersion]);

    // Load cycles when tab or relationship filter changes
    useEffect(() => {
        let cancelled = false;
        if (!repositoryId || activeTab !== "cycles") return undefined;

        async function loadCycles() {
            setCyclesLoading(true);
            setCyclesError("");
            try {
                const res = await architectureApi.getCycles(repositoryId, {
                    indexVersion: activeIndexVersion || undefined,
                    relationshipType: cycleRelType,
                });
                if (!cancelled) {
                    setCyclesData(summarizeCycleReport(res.data?.data));
                }
            } catch (err) {
                if (!cancelled) {
                    setCyclesData(null);
                    setCyclesError(extractApiErrorMessage(err, "Unable to analyze circular dependencies."));
                }
            } finally {
                if (!cancelled) setCyclesLoading(false);
            }
        }

        loadCycles();
        return () => {
            cancelled = true;
        };
    }, [repositoryId, activeIndexVersion, activeTab, cycleRelType]);

    // Load static Route -> Controller -> Service -> Model flows
    useEffect(() => {
        let cancelled = false;
        if (!repositoryId || activeTab !== "flows") return undefined;

        async function loadFlows() {
            setFlowsLoading(true);
            setFlowsError("");
            try {
                const res = await architectureApi.getFlows(repositoryId, {
                    version: activeIndexVersion || undefined,
                    route: flowRouteFilter.trim(),
                    maxDepth: 5,
                });
                if (!cancelled) {
                    const summary = summarizeFlowReport(res.data?.data);
                    setFlowsData(summary);
                    setSelectedFlowId((prev) => {
                        if (prev && summary?.flows?.some((f) => f.id === prev)) return prev;
                        return summary?.flows?.[0]?.id || "";
                    });
                    setSelectedFlowNode(null);
                }
            } catch (err) {
                if (!cancelled) {
                    setFlowsData(null);
                    setFlowsError(extractApiErrorMessage(err, "Unable to analyze static request flows."));
                }
            } finally {
                if (!cancelled) setFlowsLoading(false);
            }
        }

        loadFlows();
        return () => {
            cancelled = true;
        };
    }, [repositoryId, activeIndexVersion, activeTab, flowRouteFilter]);

    // Load Phase 6 deterministic architectural health report
    useEffect(() => {
        let cancelled = false;
        if (!repositoryId || activeTab !== "health") return undefined;

        async function loadHealth() {
            setHealthLoading(true);
            setHealthError("");
            try {
                const res = await architectureApi.getHealth(repositoryId, {
                    version: activeIndexVersion || undefined,
                });
                if (!cancelled) {
                    setHealthData(summarizeHealthReport(res.data?.data));
                }
            } catch (err) {
                if (!cancelled) {
                    setHealthData(null);
                    setHealthError(extractApiErrorMessage(err, "Unable to analyze repository health."));
                }
            } finally {
                if (!cancelled) setHealthLoading(false);
            }
        }

        loadHealth();
        return () => {
            cancelled = true;
        };
    }, [repositoryId, activeIndexVersion, activeTab]);

    async function handleAnalyzeImpact(event) {
        if (event) event.preventDefault();
        const check = validateImpactInput(impactTarget);
        if (!check.valid) {
            setImpactError(check.error);
            return;
        }
        setImpactLoading(true);
        setImpactError("");
        try {
            const res = await architectureApi.getImpact(repositoryId, {
                targetPath: check.targetPath,
                indexVersion: activeIndexVersion || undefined,
                maxDepth: Number(impactMaxDepth) || 10,
            });
            setImpactData(summarizeImpactReport(res.data?.data));
        } catch (err) {
            setImpactData(null);
            setImpactError(extractApiErrorMessage(err, "Unable to analyze static potential impact."));
        } finally {
            setImpactLoading(false);
        }
    }

    async function handleRunDiff(event) {
        if (event) event.preventDefault();
        const check = validateDiffVersions(baseVersion, targetVersion);
        if (!check.valid) {
            setDiffError(check.error);
            return;
        }
        setDiffLoading(true);
        setDiffError("");
        try {
            const res = await architectureApi.getSnapshotDiff(repositoryId, {
                baseVersion: check.baseVersion,
                targetVersion: check.targetVersion,
            });
            setDiffData(summarizeDiffReport(res.data?.data));
        } catch (err) {
            setDiffData(null);
            setDiffError(extractApiErrorMessage(err, "Unable to compare architecture snapshots."));
        } finally {
            setDiffLoading(false);
        }
    }

    return (
        <section className="architecture-list-panel" aria-label="Static graph intelligence">
            <div className="architecture-list-heading">
                <div>
                    <ShieldCheck size={18} />
                    <strong>Static graph intelligence</strong>
                </div>
                <span>
                    Static analysis{activeIndexVersion ? ` · snapshot v${activeIndexVersion}` : ""}
                </span>
            </div>

            <div className="architecture-filters" style={{ marginBottom: 14, flexWrap: "wrap" }}>
                {TABS.map((tab) => {
                    const Icon = tab.icon;
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            className={activeTab === tab.id ? "active" : ""}
                            onClick={() => setActiveTab(tab.id)}
                            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                        >
                            <Icon size={14} />
                            {tab.label}
                        </button>
                    );
                })}
            </div>

            {activeTab === "flows" && (() => {
                const activeFlow = flowsData?.flows?.find((f) => f.id === selectedFlowId) || flowsData?.flows?.[0] || null;
                return (
                    <div>
                        <div className="architecture-notice" style={{ marginBottom: 12 }}>
                            <AlertCircle size={16} />
                            <span>
                                <strong>Static analysis — potential request flow, not runtime tracing.</strong>{" "}
                                Only explicit route mounts and static call evidence are shown; bare imports never create edges.
                            </span>
                        </div>

                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                            <input
                                value={flowRouteFilter}
                                onChange={(e) => setFlowRouteFilter(e.target.value)}
                                placeholder="Filter routes (e.g. /analyze, GET, architecture.routes.js)"
                                style={{ flex: "1 1 260px", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text-primary)" }}
                            />
                        </div>

                        {flowsLoading ? (
                            <div className="architecture-state" style={{ minHeight: 110 }}>
                                <LoaderCircle size={22} className="spin" />
                                <p>Tracing static Route → Controller → Service → Model flows...</p>
                            </div>
                        ) : flowsError ? (
                            <div className="architecture-notice">
                                <AlertCircle size={16} />
                                <span>{flowsError}</span>
                            </div>
                        ) : !flowsData || flowsData.flows.length === 0 ? (
                            <div className="architecture-notice">
                                <Route size={16} />
                                <span>No backend route flows were statically detected in this snapshot.</span>
                            </div>
                        ) : (
                            <div>
                                <p style={{ fontSize: 13, marginBottom: 10 }}>
                                    <strong>{flowsData.summary.totalRoutes}</strong> routes ·{" "}
                                    <strong>{flowsData.summary.completeToModel}</strong> to model ·{" "}
                                    <strong>{flowsData.summary.partialToService}</strong> to service ·{" "}
                                    <strong>{flowsData.summary.partialToController}</strong> to controller ·{" "}
                                    <strong>{flowsData.summary.unresolvedHandlers}</strong> unresolved ·{" "}
                                    <strong>{flowsData.summary.ambiguousHandlers}</strong> ambiguous
                                </p>

                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                                    {flowsData.routes.slice(0, 20).map((r) => (
                                        <button
                                            key={r.id}
                                            type="button"
                                            className={activeFlow?.id === r.id ? "architecture-refresh" : ""}
                                            onClick={() => {
                                                setSelectedFlowId(r.id);
                                                setSelectedFlowNode(null);
                                            }}
                                            style={{
                                                fontSize: 12,
                                                padding: "5px 10px",
                                                borderRadius: 6,
                                                border: "1px solid var(--border)",
                                                background: activeFlow?.id === r.id ? "var(--surface-secondary)" : "var(--surface)",
                                                color: "var(--text-primary)",
                                                cursor: "pointer",
                                            }}
                                        >
                                            <strong>{r.method}</strong> {r.routePath}
                                        </button>
                                    ))}
                                </div>

                                {activeFlow && (
                                    <div className="architecture-list">
                                        <div className="architecture-list-item">
                                            <Route size={15} />
                                            <div>
                                                <strong>{activeFlow.method} {activeFlow.routePath}</strong>
                                                <span>
                                                    {activeFlow.sourceFilePath}
                                                    {activeFlow.line ? `:${activeFlow.line}` : ""} · status:{" "}
                                                    <strong>{activeFlow.status.replace(/_/g, " ")}</strong>
                                                </span>
                                            </div>
                                            <span className="importance-label">{activeFlow.origin}</span>
                                        </div>

                                        {activeFlow.nodes.map((node) => (
                                            <div
                                                key={node.id}
                                                className="architecture-list-item"
                                                onClick={() => setSelectedFlowNode(node)}
                                                style={{ cursor: "pointer" }}
                                            >
                                                <ShieldCheck size={14} />
                                                <div>
                                                    <strong>{node.symbolName}</strong>
                                                    <span>
                                                        {node.filePath || "Unresolved target"}
                                                        {node.line ? `:${node.line}` : ""}
                                                    </span>
                                                </div>
                                                <span className="importance-label">{node.layer}</span>
                                            </div>
                                        ))}

                                        {activeFlow.edges.map((edge, idx) => (
                                            <div key={`${edge.source}-${edge.target}-${idx}`} className="architecture-list-item">
                                                <GitCompare size={14} />
                                                <div>
                                                    <strong>
                                                        {edge.relationshipType} ({edge.classification.replace(/_/g, " ")})
                                                    </strong>
                                                    <span>
                                                        Evidence: {edge.evidenceFile}
                                                        {edge.evidenceLine ? `:${edge.evidenceLine}` : ""} — {edge.evidence}
                                                        {edge.reason ? ` · ${edge.reason}` : ""}
                                                    </span>
                                                </div>
                                                <span className="importance-label">
                                                    {edge.unresolved ? "unresolved" : `${Math.round((edge.confidence || 0) * 100)}%`}
                                                </span>
                                            </div>
                                        ))}

                                        {selectedFlowNode && (
                                            <div className="architecture-notice" style={{ marginTop: 8 }}>
                                                <AlertCircle size={15} />
                                                <span>
                                                    Selected node: <strong>{selectedFlowNode.symbolName}</strong> ({selectedFlowNode.symbolType}, layer: {selectedFlowNode.layer})
                                                    {selectedFlowNode.filePath ? ` in ${selectedFlowNode.filePath}${selectedFlowNode.line ? `:${selectedFlowNode.line}` : ""}` : " — unresolved symbol"}.
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                );
            })()}

            {activeTab === "cycles" && (
                <div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 13, opacity: 0.85 }}>
                            Detects strongly connected components via Tarjan&apos;s algorithm on static relationships (not runtime traces).
                        </span>
                        <div className="architecture-filters">
                            {["imports", "all", "calls"].map((type) => (
                                <button
                                    key={type}
                                    type="button"
                                    className={cycleRelType === type ? "active" : ""}
                                    onClick={() => setCycleRelType(type)}
                                >
                                    {type === "imports" ? "Imports only" : type === "all" ? "All edges" : "Calls only"}
                                </button>
                            ))}
                        </div>
                    </div>

                    {cyclesLoading ? (
                        <div className="architecture-state" style={{ minHeight: 110 }}>
                            <LoaderCircle size={22} className="spin" />
                            <p>Analyzing static dependency cycles...</p>
                        </div>
                    ) : cyclesError ? (
                        <div className="architecture-notice">
                            <AlertCircle size={16} />
                            <span>{cyclesError}</span>
                        </div>
                    ) : cyclesData && !cyclesData.hasCycles ? (
                        <div className="architecture-notice">
                            <ShieldCheck size={16} />
                            <span>
                                No circular dependencies detected for <strong>{cycleRelType}</strong> relationships in this snapshot.
                            </span>
                        </div>
                    ) : cyclesData ? (
                        <div>
                            <p style={{ fontSize: 13, marginBottom: 10 }}>
                                <strong>{cyclesData.cycleCount}</strong> cycle{cyclesData.cycleCount === 1 ? "" : "s"} affecting{" "}
                                <strong>{cyclesData.affectedNodeCount}</strong> file{cyclesData.affectedNodeCount === 1 ? "" : "s"}.
                                {cycleRelType !== "imports" && " Note: intra-file call relationships appear as size-1 self-loops."}
                            </p>
                            <div className="architecture-list">
                                {cyclesData.cycles.slice(0, 20).map((cycle, idx) => (
                                    <div key={`${cycle.members.join(",")}-${idx}`} className="architecture-list-item">
                                        <RefreshCw size={15} />
                                        <div>
                                            <strong>
                                                {cycle.type === "self_loop" ? "Self-loop" : `Cycle (${cycle.size} files)`}
                                            </strong>
                                            <span>{cycle.members.join(" -> ")}</span>
                                        </div>
                                        <span className="importance-label">{cycle.edges?.length || 0} edges</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}
                </div>
            )}

            {activeTab === "impact" && (
                <div>
                    <div className="architecture-notice" style={{ marginBottom: 12 }}>
                        <AlertCircle size={16} />
                        <span>
                            Results represent <strong>static potential impact</strong> derived from reverse dependency traversal, not guaranteed runtime breakage.
                        </span>
                    </div>

                    <form onSubmit={handleAnalyzeImpact} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
                        <input
                            list="phase2-impact-files"
                            value={impactTarget}
                            onChange={(e) => setImpactTarget(e.target.value)}
                            placeholder="Select or enter file path (e.g. backend/src/utils/ApiError.js)"
                            style={{ flex: "1 1 280px", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text-primary)" }}
                        />
                        <datalist id="phase2-impact-files">
                            {availableFiles.map((filePath) => (
                                <option key={filePath} value={filePath} />
                            ))}
                        </datalist>
                        <input
                            type="number"
                            min={1}
                            max={20}
                            value={impactMaxDepth}
                            onChange={(e) => setImpactMaxDepth(e.target.value)}
                            aria-label="Max traversal depth"
                            title="Max traversal depth"
                            style={{ width: 80, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text-primary)" }}
                        />
                        <button type="submit" className="btn-primary" disabled={impactLoading} style={{ padding: "8px 14px" }}>
                            {impactLoading ? "Analyzing..." : "Analyze impact"}
                        </button>
                    </form>

                    {impactError && (
                        <div className="architecture-notice">
                            <AlertCircle size={16} />
                            <span>{impactError}</span>
                        </div>
                    )}

                    {impactLoading && (
                        <div className="architecture-state" style={{ minHeight: 110 }}>
                            <LoaderCircle size={22} className="spin" />
                            <p>Traversing reverse dependencies...</p>
                        </div>
                    )}

                    {!impactLoading && impactData && !impactData.found && (
                        <div className="architecture-notice">
                            <AlertCircle size={16} />
                            <span>
                                Target file <strong>{impactData.target}</strong> was not found in the active snapshot graph.
                            </span>
                        </div>
                    )}

                    {!impactLoading && impactData && impactData.found && (
                        <div>
                            <p style={{ fontSize: 13, marginBottom: 10 }}>
                                Static potential impact for <strong>{impactData.target}</strong>
                                {impactData.targetLayer ? ` (${impactData.targetLayer})` : ""}:{" "}
                                <strong>{impactData.summary.directCount}</strong> direct,{" "}
                                <strong>{impactData.summary.transitiveCount}</strong> transitive{" "}
                                ({impactData.totalAffectedCount} total) ·{" "}
                                <strong>{impactData.summary.affectedRouteCount}</strong> routes ·{" "}
                                <strong>{impactData.summary.affectedControllerCount}</strong> controllers ·{" "}
                                <strong>{impactData.summary.affectedServiceCount}</strong> services ·{" "}
                                <strong>{impactData.summary.affectedModelCount}</strong> models.
                                {impactData.truncated ? " (Showing bounded subset.)" : ""}
                            </p>

                            {impactData.totalAffectedCount === 0 ? (
                                <div className="architecture-notice">
                                    <ShieldCheck size={16} />
                                    <span>No static dependents found for this file in the current snapshot.</span>
                                </div>
                            ) : (
                                <div className="architecture-list">
                                    {[...impactData.directDependents, ...impactData.transitiveDependents]
                                        .slice(0, 30)
                                        .map((item) => (
                                            <Link
                                                key={`${item.path}-${item.depth}`}
                                                to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(item.path)}${item.evidenceLine ? `&line=${item.evidenceLine}` : ""}`}
                                                className="architecture-list-item"
                                                style={{ textDecoration: "none", color: "inherit" }}
                                            >
                                                <Radar size={15} />
                                                <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                                                    <strong>{item.path}</strong>
                                                    <span>
                                                        {item.depth === 1 ? "Direct" : `Transitive (depth ${item.depth})`}
                                                        {item.layer ? ` · ${item.layer}` : ""} · via {item.via} ({item.relationshipType})
                                                        {item.evidence ? ` · Evidence: ${item.evidence}` : ""}
                                                        {Array.isArray(item.impactPath) && item.impactPath.length > 1 ? ` · Path: ${item.impactPath.join(" → ")}` : ""}
                                                    </span>
                                                </div>
                                                <span className="importance-label">depth {item.depth}</span>
                                            </Link>
                                        ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {activeTab === "diff" && (
                <div>
                    <form onSubmit={handleRunDiff} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
                        <label style={{ fontSize: 12 }}>
                            Base version{" "}
                            <input
                                type="number"
                                min={1}
                                value={baseVersion}
                                onChange={(e) => setBaseVersion(e.target.value)}
                                style={{ width: 80, marginLeft: 4, padding: "6px 8px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text-primary)" }}
                            />
                        </label>
                        <label style={{ fontSize: 12 }}>
                            Target version{" "}
                            <input
                                type="number"
                                min={1}
                                value={targetVersion}
                                onChange={(e) => setTargetVersion(e.target.value)}
                                style={{ width: 80, marginLeft: 4, padding: "6px 8px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text-primary)" }}
                            />
                        </label>
                        <button type="submit" className="btn-primary" disabled={diffLoading} style={{ padding: "8px 14px" }}>
                            {diffLoading ? "Comparing..." : "Compare snapshots"}
                        </button>
                    </form>

                    {diffError && (
                        <div className="architecture-notice">
                            <AlertCircle size={16} />
                            <span>{diffError}</span>
                        </div>
                    )}

                    {diffLoading && (
                        <div className="architecture-state" style={{ minHeight: 110 }}>
                            <LoaderCircle size={22} className="spin" />
                            <p>Comparing static graph snapshots...</p>
                        </div>
                    )}

                    {!diffLoading && diffData && !diffData.hasChanges && (
                        <div className="architecture-notice">
                            <ShieldCheck size={16} />
                            <span>
                                No structural differences detected between snapshot v{diffData.baseVersion} and v{diffData.targetVersion}.
                            </span>
                        </div>
                    )}

                    {!diffLoading && diffData && diffData.hasChanges && (
                        <div className="architecture-list">
                            <div className="architecture-list-item">
                                <GitCompare size={15} />
                                <div>
                                    <strong>Snapshot v{diffData.baseVersion} → v{diffData.targetVersion}</strong>
                                    <span>
                                        +{diffData.summary.addedNodeCount} / -{diffData.summary.removedNodeCount} files · +{diffData.summary.addedEdgeCount} / -{diffData.summary.removedEdgeCount} edges · {diffData.summary.changedRelationshipCount} relationship changes
                                    </span>
                                </div>
                            </div>
                            {diffData.addedNodes.slice(0, 10).map((path) => (
                                <div key={`add-${path}`} className="architecture-list-item">
                                    <strong>+ File</strong>
                                    <span>{path}</span>
                                </div>
                            ))}
                            {diffData.removedNodes.slice(0, 10).map((path) => (
                                <div key={`rem-${path}`} className="architecture-list-item">
                                    <strong>- File</strong>
                                    <span>{path}</span>
                                </div>
                            ))}
                            {diffData.changedRelationships.slice(0, 10).map((change) => (
                                <div key={`chg-${change.source}-${change.target}`} className="architecture-list-item">
                                    <strong>Changed</strong>
                                    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                                        {change.source} → {change.target} ({change.fromTypes.join(", ")} → {change.toTypes.join(", ")})
                                    </span>
                                </div>
                            ))}
                            {diffData.changeImpact?.explanations?.slice(0, 6).map((note, idx) => (
                                <div key={`exp-${idx}`} className="architecture-notice">
                                    <AlertCircle size={14} />
                                    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{note}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {activeTab === "review" && (
                <div>
                    <div className="architecture-notice" style={{ marginBottom: 12 }}>
                        <AlertCircle size={16} />
                        <span>
                            <strong>Deterministic static change review</strong> — connects a unified Git diff to snapshot v{activeIndexVersion || "?"} architecture relationships. Not runtime tracing.
                        </span>
                    </div>

                    <form
                        onSubmit={async (event) => {
                            event.preventDefault();
                            const check = validateDiffInput(reviewDiffText);
                            if (!check.valid) {
                                setReviewError(check.error);
                                setReviewData(null);
                                return;
                            }
                            setReviewLoading(true);
                            setReviewError("");
                            try {
                                const res = await architectureApi.analyzeChangeReview(repositoryId, {
                                    diff: check.diff,
                                    version: activeIndexVersion || undefined,
                                    maxDepth: 10,
                                });
                                setReviewData(summarizeChangeReviewReport(res.data?.data));
                            } catch (err) {
                                setReviewData(null);
                                setReviewError(extractApiErrorMessage(err, "Unable to analyze Git diff."));
                            } finally {
                                setReviewLoading(false);
                            }
                        }}
                        style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}
                    >
                        <textarea
                            rows={6}
                            value={reviewDiffText}
                            onChange={(e) => setReviewDiffText(e.target.value)}
                            placeholder={"Paste unified Git diff here, e.g.:\ndiff --git a/backend/src/utils/ApiError.js b/backend/src/utils/ApiError.js\n--- a/backend/src/utils/ApiError.js\n+++ b/backend/src/utils/ApiError.js\n@@ -1,3 +1,4 @@\n..."}
                            style={{
                                width: "100%",
                                fontFamily: "monospace",
                                fontSize: 12,
                                padding: 10,
                                borderRadius: 8,
                                border: "1px solid var(--border)",
                                background: "var(--surface)",
                                color: "var(--text-primary)",
                                resize: "vertical",
                            }}
                        />
                        <div>
                            <button type="submit" className="btn-primary" disabled={reviewLoading} style={{ padding: "8px 14px" }}>
                                {reviewLoading ? "Analyzing diff..." : "Review change"}
                            </button>
                        </div>
                    </form>

                    {reviewError && (
                        <div className="architecture-notice" style={{ marginBottom: 10 }}>
                            <AlertCircle size={16} />
                            <span>{reviewError}</span>
                        </div>
                    )}

                    {reviewLoading && (
                        <div className="architecture-state" style={{ minHeight: 110 }}>
                            <LoaderCircle size={22} className="spin" />
                            <p>Mapping Git diff to architecture snapshot...</p>
                        </div>
                    )}

                    {!reviewLoading && reviewData && (
                        <div className="architecture-list">
                            <div className="architecture-list-item">
                                <FileDiff size={15} />
                                <div style={{ minWidth: 0, overflowWrap: "anywhere", display: "flex", flexDirection: "column", gap: 3 }}>
                                    <strong>
                                        Change summary · Risk: {String(reviewData.summary.overallRiskLevel || "low").toUpperCase()}
                                    </strong>
                                    <span>
                                        {reviewData.summary.changedFileCount} changed ({reviewData.summary.modifiedCount} modified, {reviewData.summary.addedCount} added, {reviewData.summary.deletedCount} deleted, {reviewData.summary.renamedCount} renamed) ·{" "}
                                        {reviewData.summary.impactedFileCount} potentially impacted ·{" "}
                                        {reviewData.summary.affectedRouteCount} routes ·{" "}
                                        {reviewData.summary.relevantTestCount} tests
                                    </span>
                                </div>
                                <span className="importance-label">{reviewData.aiAssisted ? "AI + static" : "static only"}</span>
                            </div>

                            {reviewData.changedFiles.map((file) => (
                                <Link
                                    key={`${file.changeType}-${file.path}`}
                                    to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(file.path)}${file.changedRanges?.[0]?.startLine ? `&line=${file.changedRanges[0].startLine}` : ""}`}
                                    className="architecture-list-item"
                                    style={{ textDecoration: "none", color: "inherit" }}
                                >
                                    <FileDiff size={14} />
                                    <div style={{ minWidth: 0, overflowWrap: "anywhere", display: "flex", flexDirection: "column", gap: 3 }}>
                                        <strong>
                                            [{file.changeType}] {file.path}
                                        </strong>
                                        <span>
                                            layer: {file.layer} · +{file.additions} / -{file.deletions}
                                            {file.inSnapshot ? ` · ${file.impactSummary?.directCount ?? 0} direct, ${file.impactSummary?.transitiveCount ?? 0} transitive` : " · not in snapshot"}
                                            {file.changedSymbols?.length > 0 ? ` · Symbols: ${file.changedSymbols.map((s) => s.name).join(", ")}` : ""}
                                        </span>
                                    </div>
                                    <span className="importance-label">{file.inSnapshot ? "in snapshot" : "new/unindexed"}</span>
                                </Link>
                            ))}

                            {reviewData.architecturalRisks.map((risk, idx) => (
                                <div key={`risk-${risk.code}-${idx}`} className="architecture-notice">
                                    <AlertCircle size={14} />
                                    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                                        <strong>[{risk.severity.toUpperCase()}] {risk.code}:</strong> {risk.message}
                                    </span>
                                </div>
                            ))}

                            {reviewData.testRecommendations.length > 0 && (
                                <>
                                    {reviewData.testRecommendations.slice(0, 10).map((t) => (
                                        <Link
                                            key={`test-${t.path}`}
                                            to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(t.path)}${t.evidenceLine ? `&line=${t.evidenceLine}` : ""}`}
                                            className="architecture-list-item"
                                            style={{ textDecoration: "none", color: "inherit" }}
                                        >
                                            <ShieldCheck size={14} />
                                            <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                                                <strong>Test: {t.path}</strong>
                                                <span>
                                                    [{t.classification}] {t.reason}
                                                </span>
                                            </div>
                                            <span className="importance-label">{Math.round((t.confidence || 0) * 100)}%</span>
                                        </Link>
                                    ))}
                                </>
                            )}
                        </div>
                    )}
                </div>
            )}

            {activeTab === "health" && (
                <div>
                    <div className="architecture-notice" style={{ marginBottom: 12 }}>
                        <AlertCircle size={16} />
                        <span>
                            <strong>Static architectural health analysis</strong> — transparent measured indicators and heuristic warnings (no arbitrary single score). Not confirmed runtime defects.
                        </span>
                    </div>

                    {healthLoading ? (
                        <div className="architecture-state" style={{ minHeight: 110 }}>
                            <LoaderCircle size={22} className="spin" />
                            <p>Computing snapshot-scoped architectural health indicators...</p>
                        </div>
                    ) : healthError ? (
                        <div className="architecture-notice">
                            <AlertCircle size={16} />
                            <span>{healthError}</span>
                        </div>
                    ) : !healthData ? (
                        <div className="architecture-notice">
                            <Activity size={16} />
                            <span>No health data available for this snapshot.</span>
                        </div>
                    ) : (
                        <div className="architecture-list">
                            <div className="architecture-list-item">
                                <Activity size={15} />
                                <div style={{ minWidth: 0, overflowWrap: "anywhere", display: "flex", flexDirection: "column", gap: 3 }}>
                                    <strong>Measured indicators (snapshot v{healthData.indexVersion ?? "?"})</strong>
                                    <span>
                                        {healthData.metrics.nodeCount ?? 0} nodes · {healthData.metrics.edgeCount ?? 0} edges ·{" "}
                                        {healthData.metrics.importCycleCount ?? 0} import cycles ·{" "}
                                        {healthData.metrics.crossLayerViolationCount ?? 0} cross-layer ·{" "}
                                        avg/max fan-in: {healthData.metrics.avgFanIn ?? 0}/{healthData.metrics.maxFanIn ?? 0} ·{" "}
                                        avg/max fan-out: {healthData.metrics.avgFanOut ?? 0}/{healthData.metrics.maxFanOut ?? 0} ·{" "}
                                        {healthData.metrics.hotspotCount ?? 0} hotspots
                                    </span>
                                </div>
                                <span className="importance-label">
                                    H:{healthData.severityDistribution.high} M:{healthData.severityDistribution.medium} L:{healthData.severityDistribution.low}
                                </span>
                            </div>

                            {healthData.hotspots.slice(0, 6).map((h) => (
                                <Link
                                    key={`hs-${h.path}`}
                                    to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(h.path)}`}
                                    className="architecture-list-item"
                                    style={{ textDecoration: "none", color: "inherit" }}
                                >
                                    <Radar size={14} />
                                    <div style={{ minWidth: 0, overflowWrap: "anywhere", display: "flex", flexDirection: "column", gap: 3 }}>
                                        <strong>Hotspot: {h.path}</strong>
                                        <span>
                                            layer: {h.layer} · {h.directDependents} direct, {h.transitiveDependents} transitive ({h.totalPotentialImpact} total) · layers: {(h.layersImpacted || []).join(", ") || "none"}
                                        </span>
                                    </div>
                                    <span className="importance-label">{h.inCycle ? "in cycle" : h.category}</span>
                                </Link>
                            ))}

                            {healthData.findings.slice(0, 12).map((f, idx) => (
                                <Link
                                    key={`find-${f.type}-${f.file}-${idx}`}
                                    to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(f.file || "")}${f.evidence?.[0]?.line ? `&line=${f.evidence[0].line}` : ""}`}
                                    className="architecture-list-item"
                                    style={{ textDecoration: "none", color: "inherit" }}
                                >
                                    <AlertCircle size={14} />
                                    <div style={{ minWidth: 0, overflowWrap: "anywhere", display: "flex", flexDirection: "column", gap: 3 }}>
                                        <strong>[{f.severity.toUpperCase()}] {f.type}: {f.file}</strong>
                                        <span>
                                            [{f.category}] {f.explanation}
                                        </span>
                                    </div>
                                    <span className="importance-label">{String(f.measuredValue)}</span>
                                </Link>
                            ))}

                            {healthData.recommendations.slice(0, 6).map((rec, idx) => (
                                <div key={`rec-${rec.findingType}-${idx}`} className="architecture-notice">
                                    <ShieldCheck size={14} />
                                    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                                        <strong>[{rec.priority.toUpperCase()}] {rec.findingType}:</strong> {rec.suggestedInvestigation} ({rec.reason})
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}
