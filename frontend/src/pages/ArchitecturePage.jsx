
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import {
    ReactFlow,
    Background,
    Controls,
    MiniMap,
    MarkerType,
} from "@xyflow/react";

import "@xyflow/react/dist/style.css";

import {
    Network,
    LoaderCircle,
    RefreshCw,
    Search,
    FileCode,
    Package,
    GitBranch,
    ArrowUpRight,
    X,
    Layers,
    AlertCircle,
} from "lucide-react";

import toast from "react-hot-toast";
import api from "../api/axios.js";
import RepositoryLayout from "../components/RepositoryLayout.jsx";
import StaticGraphIntelligencePanel from "../components/StaticGraphIntelligencePanel.jsx";

const MAX_GRAPH_NODES = 70;
const MAX_GRAPH_EDGES = 100;

function getFileName(path = "") {
    return path.split("/").pop() || path;
}

function createGraph(relationships, entryPoints, importantModules) {
    const nodesMap = new Map();
    const edges = [];

    const entryPointPaths = new Set(
        (entryPoints || []).map((item) => item.path)
    );

    const importantPaths = new Map(
        (importantModules || []).map((item) => [
            item.path,
            item,
        ])
    );

    function addNode(path, external = false) {
        if (!path) return null;

        const id = external
            ? `external:${path}`
            : `file:${path}`;

        if (nodesMap.has(id)) return id;

        if (nodesMap.size >= MAX_GRAPH_NODES) return null;

        const important = importantPaths.get(path);

        nodesMap.set(id, {
            id,
            label: external ? path : getFileName(path),
            path,
            external,
            entryPoint: !external && entryPointPaths.has(path),
            important: Boolean(important),
            importance: important?.importance || "normal",
            language: important?.language || "Unknown",
            incomingCount: important?.incomingCount ?? 0,
            outgoingCount: important?.outgoingCount ?? 0,
        });

        return id;
    }

    for (const relationship of relationships || []) {
        if (edges.length >= MAX_GRAPH_EDGES) break;

        const sourcePath = relationship.sourceFilePath;

        const targetPath = relationship.isExternal
            ? relationship.targetModule
            : relationship.targetFilePath;

        if (!sourcePath || !targetPath) continue;

        const sourceId = addNode(sourcePath);

        const targetId = addNode(
            targetPath,
            Boolean(relationship.isExternal)
        );

        // Do not create edges with missing endpoints.
        if (!sourceId || !targetId) continue;

        edges.push({
            id: relationship._id ||
                `${sourceId}-${targetId}-${edges.length}`,
            source: sourceId,
            target: targetId,
            label: relationship.relationshipType || "imports",
            type: "smoothstep",
            animated: false,
            markerEnd: {
                type: MarkerType.ArrowClosed,
                width: 16,
                height: 16,
            },
            style: {
                stroke: relationship.isExternal
                    ? "#a78bfa"
                    : "#64748b",
                strokeWidth: 1.6,
            },
            labelStyle: {
                fill: "var(--text-secondary)",
                fontSize: 10,
            },
            labelBgStyle: {
                fill: "var(--surface)",
            },
        });
    }

    const incoming = new Map();
    const outgoing = new Map();

    edges.forEach((edge) => {
        incoming.set(
            edge.target,
            (incoming.get(edge.target) || 0) + 1
        );

        outgoing.set(
            edge.source,
            (outgoing.get(edge.source) || 0) + 1
        );
    });

    const columns = {
        source: [],
        middle: [],
        target: [],
    };

    for (const node of nodesMap.values()) {
        const inCount = incoming.get(node.id) || 0;
        const outCount = outgoing.get(node.id) || 0;

        if (node.external || (inCount > 0 && outCount === 0)) {
            columns.target.push(node);
        } else if (inCount === 0) {
            columns.source.push(node);
        } else {
            columns.middle.push(node);
        }
    }

    const positionedNodes = [];

    const addColumn = (items, x) => {
        items.forEach((node, index) => {
            const isExternal = node.external;

            positionedNodes.push({
                id: node.id,
                position: {
                    x,
                    y: index * 125,
                },
                data: {
                    label: node.label,
                    ...node,
                },
                style: {
                    width: 245,
                    padding: "12px 14px",
                    borderRadius: 10,
                    border: `1px solid ${isExternal
                            ? "#8b5cf6"
                            : node.entryPoint
                                ? "#6366f1"
                                : node.important
                                    ? "#0d9488"
                                    : "var(--border)"
                        }`,
                    background: isExternal
                        ? "var(--surface-secondary)"
                        : "var(--surface)",
                    color: "var(--text-primary)",
                    boxShadow: "0 3px 12px rgba(0,0,0,0.08)",
                    fontSize: 12,
                    fontWeight: 600,
                },
            });
        });
    };

    addColumn(columns.source, 0);
    addColumn(columns.middle, 360);
    addColumn(columns.target, 720);

    return {
        nodes: positionedNodes,
        edges,
        totalNodes: nodesMap.size,
        totalEdges: edges.length,
    };
}

export default function ArchitecturePage() {
    const { repositoryId } = useParams();

    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState("all");
    const [selectedNode, setSelectedNode] = useState(null);
    const [intelTab, setIntelTab] = useState("cycles");
    const [impactTargetPath, setImpactTargetPath] = useState("");

    const [refreshKey, setRefreshKey] = useState(0);
    const [loadError, setLoadError] = useState("");

    useEffect(() => {
        let cancelled = false;

        async function loadArchitecture() {
            try {
                setLoading(true);
                setLoadError("");

                const response = await api.get(
                    `/api/v1/repositories/${repositoryId}/architecture`,
                    {
                        params: {
                            includeExternal: true,
                            limit: 200,
                            page: 1,
                        },
                    }
                );

                if (!cancelled) {
                    setData(response.data?.data || null);
                    setSelectedNode(null);
                }
            } catch (error) {
                if (!cancelled) {
                    const message = error.response?.data?.error?.message || error.friendlyMessage || "Unable to load repository architecture.";
                    setLoadError(message);
                    toast.error(message);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        loadArchitecture();

        return () => {
            cancelled = true;
        };
    }, [repositoryId, refreshKey]);

    const filteredRelationships = useMemo(() => {
        const relationships = data?.relationships || [];

        return relationships.filter((relationship) => {
            const matchesFilter =
                filter === "all" ||
                (filter === "internal" && !relationship.isExternal) ||
                (filter === "external" && relationship.isExternal);

            const query = search.trim().toLowerCase();

            const matchesSearch =
                !query ||
                relationship.sourceFilePath?.toLowerCase().includes(query) ||
                relationship.targetFilePath?.toLowerCase().includes(query) ||
                relationship.targetModule?.toLowerCase().includes(query);

            return matchesFilter && matchesSearch;
        });
    }, [data, filter, search]);

    const graph = useMemo(
        () =>
            createGraph(
                filteredRelationships,
                data?.entryPoints || [],
                data?.importantModules || []
            ),
        [filteredRelationships, data]
    );

    const handleNodeClick = useCallback((event, node) => {
        setSelectedNode(node.data);
    }, []);

    const metadata = data?.metadata || {};

    const internalCount = metadata.internalDependencies ?? 0;
    const externalCount = metadata.externalDependencies ?? 0;

    const stats = [
        {
            label: "Files analyzed",
            value: metadata.totalFilesAnalyzed ?? 0,
            icon: FileCode,
        },
        {
            label: "Parsed files",
            value: metadata.parsedFilesCount ?? 0,
            icon: Layers,
        },
        {
            label: "Internal dependencies",
            value: internalCount,
            icon: GitBranch,
        },
        {
            label: "External dependencies",
            value: externalCount,
            icon: Package,
        },
    ];

    return (
        <RepositoryLayout>
        <div className="architecture-page">

            {/* Page heading */}

            <div className="page-heading">
                <div>
                    <p className="eyebrow">CODE UNDERSTANDING</p>
                    <h1>Architecture Explorer</h1>
                    <p>
                        Discover how files and modules connect inside
                        your repository.
                    </p>
                </div>

                <button
                    type="button"
                    className="architecture-refresh"
                    onClick={() => setRefreshKey((value) => value + 1)}
                    disabled={loading}
                >
                    <RefreshCw
                        size={16}
                        className={loading ? "spin" : ""}
                    />
                    Refresh
                </button>
            </div>

            {/* Statistics */}

            {!loading && data && (
                <div className="architecture-stats">
                    {stats.map((stat) => {
                        const Icon = stat.icon;

                        return (
                            <div className="architecture-stat" key={stat.label}>
                                <div className="architecture-stat-icon">
                                    <Icon size={19} />
                                </div>

                                <div>
                                    <p>{stat.label}</p>
                                    <strong>
                                        {Number(stat.value).toLocaleString()}
                                    </strong>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Graph container */}

            <section className="architecture-panel">

                <div className="architecture-toolbar">
                    <div>
                        <Network size={19} />
                        <strong>Dependency graph</strong>
                        {!loading && (
                            <span className="architecture-count">
                                {graph.totalNodes} nodes · {graph.totalEdges} connections
                            </span>
                        )}
                    </div>

                    <div className="architecture-filters">
                        {["all", "internal", "external"].map((item) => (
                            <button
                                key={item}
                                type="button"
                                className={filter === item ? "active" : ""}
                                onClick={() => {
                                    setFilter(item);
                                    setSelectedNode(null);
                                }}
                            >
                                {item === "all"
                                    ? "All"
                                    : item === "internal"
                                        ? "Internal"
                                        : "External"}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="architecture-search">
                    <Search size={16} />

                    <input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Search files or dependencies..."
                    />
                </div>

                {loading ? (
                    <div className="architecture-state">
                        <LoaderCircle size={30} className="spin" />
                        <p>Building repository architecture...</p>
                    </div>
                ) : !data ? (
                    <div className="architecture-state">
                        <AlertCircle size={30} />
                        <strong>Architecture unavailable</strong>
                        <p>{loadError || "Could not retrieve architecture data."}</p>
                    </div>
                ) : graph.totalNodes === 0 ? (
                    <div className="architecture-state">
                        <Network size={32} />
                        <strong>No relationships found</strong>
                        <p>
                            Try changing the filters or search query.
                        </p>
                    </div>
                ) : (
                    <div className="architecture-canvas">
                        <ReactFlow
                            nodes={graph.nodes}
                            edges={graph.edges}
                            onNodeClick={handleNodeClick}
                            fitView
                            fitViewOptions={{
                                padding: 0.2,
                                maxZoom: 1,
                            }}
                            minZoom={0.15}
                            maxZoom={2}
                            nodesDraggable
                            nodesConnectable={false}
                            elementsSelectable
                            proOptions={{
                                hideAttribution: true,
                            }}
                        >
                            <Background gap={22} size={1} />
                            <Controls />

                            <MiniMap
                                nodeStrokeWidth={3}
                                zoomable
                                pannable
                            />
                        </ReactFlow>
                    </div>
                )}

                {!loading && data && (filteredRelationships.length > MAX_GRAPH_EDGES || graph.totalNodes >= MAX_GRAPH_NODES || metadata.truncated) && (
                    <div className="architecture-notice" style={{ marginTop: 10 }}>
                        <AlertCircle size={16} />
                        <span>
                            Large graph bounded to {graph.totalNodes} nodes and {graph.totalEdges} edges ({filteredRelationships.length} filtered relationships). Use search or filters to inspect specific modules.
                        </span>
                    </div>
                )}

                <div className="architecture-legend">
                    <span>
                        <i className="legend-dot entry" />
                        Entry point
                    </span>

                    <span>
                        <i className="legend-dot important" />
                        Important module
                    </span>

                    <span>
                        <i className="legend-dot external" />
                        External package
                    </span>

                    <span>
                        <i className="legend-dot internal" />
                        Internal file
                    </span>
                </div>
            </section>

            {/* Node details */}

            {selectedNode && (
                <section className="architecture-details">
                    <div className="architecture-details-header">
                        <div>
                            <FileCode size={19} />
                            <strong>Module details</strong>
                        </div>

                        <button
                            type="button"
                            onClick={() => setSelectedNode(null)}
                            aria-label="Close module details"
                        >
                            <X size={17} />
                        </button>
                    </div>

                    <h3>{selectedNode.label}</h3>

                    <p className="architecture-node-path">
                        {selectedNode.path}
                    </p>

                    <div className="architecture-detail-grid">
                        <div>
                            <span>Type</span>
                            <strong>
                                {selectedNode.external
                                    ? "External dependency"
                                    : "Repository file"}
                            </strong>
                        </div>

                        <div>
                            <span>Importance</span>
                            <strong>
                                {selectedNode.importance}
                            </strong>
                        </div>

                        <div>
                            <span>Incoming connections</span>
                            <strong>
                                {selectedNode.incomingCount}
                            </strong>
                        </div>

                        <div>
                            <span>Outgoing connections</span>
                            <strong>
                                {selectedNode.outgoingCount}
                            </strong>
                        </div>
                    </div>

                    {!selectedNode.external && (
                        <div style={{ marginTop: 14, display: "flex", gap: 8, flexWrap: "wrap" }}>
                            <Link
                                to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(selectedNode.path)}`}
                                className="btn-primary"
                                style={{ fontSize: 12, padding: "6px 12px" }}
                            >
                                <FileCode size={14} />
                                Open file in Explorer
                            </Link>
                            <button
                                type="button"
                                className="architecture-refresh"
                                style={{ fontSize: 12, padding: "6px 12px" }}
                                onClick={() => {
                                    setImpactTargetPath(selectedNode.path);
                                    setIntelTab("impact");
                                }}
                            >
                                Analyze static impact
                            </button>
                        </div>
                    )}
                </section>
            )}

            {/* Phase 2 Static Graph Intelligence (Cycles, Impact, Snapshot Diff) */}
            {!loading && data && (
                <StaticGraphIntelligencePanel
                    repositoryId={repositoryId}
                    activeIndexVersion={data.activeIndexVersion}
                    activeTab={intelTab}
                    onTabChange={setIntelTab}
                    impactTarget={impactTargetPath}
                    onImpactTargetChange={setImpactTargetPath}
                />
            )}

            {/* Architecture Layers & Legacy vs Active */}
            {!loading && data?.architectureSummary?.layers?.length > 0 && (
                <section className="architecture-list-panel">
                    <div className="architecture-list-heading">
                        <div>
                            <Layers size={18} />
                            <strong>Detected architectural layers</strong>
                        </div>
                        <span>{data.architectureSummary.layers.length} layers</span>
                    </div>

                    {data.architectureSummary.legacyVsActiveNotes && (
                        <div className="architecture-notice" style={{ marginBottom: 12 }}>
                            <AlertCircle size={16} />
                            <span>{data.architectureSummary.legacyVsActiveNotes}</span>
                        </div>
                    )}

                    <div className="architecture-list">
                        {data.architectureSummary.layers.map((layer) => (
                            <div key={layer.layer} className="architecture-list-item">
                                <Layers size={16} />
                                <div>
                                    <strong style={{ textTransform: "capitalize" }}>{layer.layer.replace(/_/g, " ")}</strong>
                                    <span>{(layer.sampleFiles || []).slice(0, 3).join(", ")}</span>
                                </div>
                                <span className="importance-label">{layer.fileCount} files</span>
                            </div>
                        ))}
                    </div>
                </section>
            )}

            {/* Entry points */}

            {!loading && data?.entryPoints?.length > 0 && (
                <section className="architecture-list-panel">
                    <div className="architecture-list-heading">
                        <div>
                            <GitBranch size={18} />
                            <strong>Detected entry points</strong>
                        </div>

                        <span>{data.entryPoints.length}</span>
                    </div>

                    <div className="architecture-list">
                        {data.entryPoints.slice(0, 12).map((item) => (
                            <Link
                                key={`${item.kind || "entry"}-${item.fileId || item.path}`}
                                to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(item.path)}${item.line ? `&line=${item.line}` : ""}`}
                                className="architecture-list-item"
                                style={{ textDecoration: "none", color: "inherit" }}
                                title={`Open ${item.path} in Explorer`}
                            >
                                <FileCode size={16} />

                                <div>
                                    <strong>{item.name} {item.kind ? `(${item.kind.replace(/_/g, " ")})` : ""}</strong>
                                    <span>{item.path}{item.evidence ? ` · ${item.evidence}` : ""}</span>
                                </div>

                                <span className="importance-label">
                                    {item.importance}
                                </span>
                            </Link>
                        ))}
                    </div>
                </section>
            )}

            {!loading && data?.metadata?.treeTruncated && (
                <div className="architecture-notice">
                    <AlertCircle size={17} />
                    <span>
                        The repository tree was truncated during indexing.
                        Some files may not be represented.
                    </span>
                </div>
            )}

            <div className="architecture-footer">
                <ArrowUpRight size={15} />
                <span>
                    Graph visualization is based on relationships
                    detected during repository analysis.
                </span>
            </div>
        </div>
        </RepositoryLayout>
    );
}
