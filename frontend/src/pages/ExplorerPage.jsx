import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useSearchParams, Link } from "react-router-dom";
import {
    Folder,
    FolderOpen,
    FileCode,
    Search,
    LoaderCircle,
    ChevronRight,
    ChevronDown,
    FileText,
    RefreshCw,
    X,
    AlertCircle,
    Copy,
    Check,
    Star,
    Sparkles,
    Code2,
} from "lucide-react";
import { Light as SyntaxHighlighter } from "react-syntax-highlighter";
import { githubGist, atomOneDark } from "react-syntax-highlighter/dist/esm/styles/hljs";
import js from "react-syntax-highlighter/dist/esm/languages/hljs/javascript";
import ts from "react-syntax-highlighter/dist/esm/languages/hljs/typescript";
import python from "react-syntax-highlighter/dist/esm/languages/hljs/python";
import json from "react-syntax-highlighter/dist/esm/languages/hljs/json";
import css from "react-syntax-highlighter/dist/esm/languages/hljs/css";
import xml from "react-syntax-highlighter/dist/esm/languages/hljs/xml";
import markdown from "react-syntax-highlighter/dist/esm/languages/hljs/markdown";
import bash from "react-syntax-highlighter/dist/esm/languages/hljs/bash";
import toast from "react-hot-toast";

import { repositoryApi } from "../api/repositoryApi.js";
import RepositoryLayout from "../components/RepositoryLayout.jsx";

SyntaxHighlighter.registerLanguage("javascript", js);
SyntaxHighlighter.registerLanguage("typescript", ts);
SyntaxHighlighter.registerLanguage("python", python);
SyntaxHighlighter.registerLanguage("json", json);
SyntaxHighlighter.registerLanguage("css", css);
SyntaxHighlighter.registerLanguage("html", xml);
SyntaxHighlighter.registerLanguage("markdown", markdown);
SyntaxHighlighter.registerLanguage("bash", bash);

const LANGUAGE_MAP = {
    js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
    ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
    py: "python", json: "json", css: "css", scss: "css",
    html: "html", htm: "html", xml: "html", md: "markdown", markdown: "markdown",
    sh: "bash", bash: "bash", zsh: "bash",
};

function getHljsLanguage(file) {
    const ext = (file?.extension || file?.path?.split(".").pop() || "").toLowerCase();
    return LANGUAGE_MAP[ext] || null;
}

function collectFolderPaths(nodes, result = []) {
    for (const node of nodes) {
        const isFolder =
            node.type !== "file" &&
            (node.type === "folder" || node.type === "directory" || (Array.isArray(node.children) && node.children.length > 0));
        if (isFolder) {
            result.push(node.path);
            if (node.children?.length) collectFolderPaths(node.children, result);
        }
    }
    return result;
}

function getImportanceBadge(importance) {
    if (importance === "high") return "text-amber-600 dark:text-amber-400";
    if (importance === "medium") return "text-blue-600 dark:text-blue-400";
    return "";
}

function ExplorerPage() {
    const { repositoryId } = useParams();
    const [searchParams] = useSearchParams();
    const targetFileParam = searchParams.get("file") || searchParams.get("path");
    const targetLineParam = searchParams.get("startLine") || searchParams.get("line");
    const targetEndLineParam = searchParams.get("endLine") || targetLineParam;
    const isDark = document.documentElement.classList.contains("dark");

    const [tree, setTree] = useState([]);
    const [search, setSearch] = useState("");
    const [expandedFolders, setExpandedFolders] = useState(() => new Set());
    const [selectedFile, setSelectedFile] = useState(null);
    const [fileContent, setFileContent] = useState("");
    const [fileSymbols, setFileSymbols] = useState([]);
    const [highlightedRange, setHighlightedRange] = useState(() =>
        targetLineParam
            ? { start: Number(targetLineParam), end: Number(targetEndLineParam || targetLineParam) }
            : null
    );
    const [loading, setLoading] = useState(true);
    const [fileLoading, setFileLoading] = useState(false);
    const [totalFiles, setTotalFiles] = useState(0);
    const [refreshKey, setRefreshKey] = useState(0);
    const [treeError, setTreeError] = useState("");
    const [copied, setCopied] = useState(false);

    const fileRequestId = useRef(0);
    const codeContainerRef = useRef(null);

    const openFile = useCallback(async (file, range = null) => {
        if (!file || file.type !== "file") return;

        const requestId = ++fileRequestId.current;
        setSelectedFile(file);
        setFileContent("");
        setFileSymbols([]);
        setHighlightedRange(range);
        setFileLoading(true);

        try {
            const [contentRes, symbolsRes] = await Promise.all([
                repositoryApi.getFileContent(repositoryId, file.path),
                repositoryApi.getSymbols(repositoryId, { filePath: file.path, limit: 100 }).catch(() => null),
            ]);
            if (requestId !== fileRequestId.current) return;

            const data = contentRes.data?.data;
            if (data?.file) {
                setSelectedFile((prev) => ({ ...prev, ...data.file, type: "file" }));
            }
            setFileContent(data?.content ?? data?.file?.content ?? "No content available.");
            setFileSymbols(symbolsRes?.data?.data?.items || []);
        } catch (error) {
            if (requestId === fileRequestId.current) {
                const message = error.response?.data?.error?.message || error.friendlyMessage || "Unable to load file content.";
                setFileContent("");
                toast.error(message);
            }
        } finally {
            if (requestId === fileRequestId.current) setFileLoading(false);
        }
    }, [repositoryId]);

    // Auto-open file & highlight line range from URL query params
    useEffect(() => {
        if (!targetFileParam || !repositoryId) return undefined;
        const parts = targetFileParam.split("/");
        const folderPaths = [];
        let cur = "";
        for (let i = 0; i < parts.length - 1; i++) {
            cur = cur ? `${cur}/${parts[i]}` : parts[i];
            folderPaths.push(cur);
        }

        const timer = setTimeout(() => {
            setExpandedFolders((prev) => new Set([...prev, ...folderPaths]));
            const range = targetLineParam
                ? { start: Number(targetLineParam), end: Number(targetEndLineParam || targetLineParam) }
                : null;
            openFile(
                {
                    path: targetFileParam,
                    name: parts[parts.length - 1],
                    type: "file",
                    extension: parts[parts.length - 1].split(".").pop(),
                },
                range
            );
        }, 0);

        return () => clearTimeout(timer);
    }, [repositoryId, targetFileParam, targetLineParam, targetEndLineParam, openFile]);

    // Scroll to highlighted line once file content finishes loading
    useEffect(() => {
        if (!highlightedRange?.start || !fileContent || fileLoading) return undefined;
        const timer = setTimeout(() => {
            const targetEl = codeContainerRef.current?.querySelector(`[data-line-number="${highlightedRange.start}"]`);
            if (targetEl) {
                targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
            }
        }, 80);
        return () => clearTimeout(timer);
    }, [highlightedRange, fileContent, fileLoading]);

    // Load repository tree and search results
    useEffect(() => {
        let cancelled = false;

        async function loadTree() {
            try {
                setLoading(true);
                setTreeError("");

                const response = await repositoryApi.getTree(repositoryId, search.trim());
                const data = response.data?.data;

                if (cancelled) return;

                const files = data?.fileTree || [];
                setTree(files);
                setTotalFiles(data?.totalMatchingFiles ?? 0);

                if (search.trim()) {
                    setExpandedFolders(new Set(collectFolderPaths(files)));
                } else {
                    setExpandedFolders((prev) => prev);
                }
            } catch (error) {
                if (!cancelled) {
                    const message = error.response?.data?.error?.message || error.friendlyMessage || "Unable to load repository files.";
                    setTreeError(message);
                    toast.error(message);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        const timeout = setTimeout(loadTree, search.trim() ? 300 : 0);
        return () => {
            cancelled = true;
            clearTimeout(timeout);
        };
    }, [repositoryId, search, refreshKey]);

    function toggleFolder(path) {
        setExpandedFolders((previous) => {
            const next = new Set(previous);
            if (next.has(path)) next.delete(path);
            else next.add(path);
            return next;
        });
    }

    async function copyContent() {
        try {
            await navigator.clipboard.writeText(fileContent);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast.error("Failed to copy.");
        }
    }

    function clearSelection() {
        fileRequestId.current += 1;
        setSelectedFile(null);
        setFileContent("");
        setFileSymbols([]);
        setHighlightedRange(null);
        setFileLoading(false);
    }

    function renderNodes(nodes, depth = 0) {
        return nodes.map((node) => {
            const isFolder =
                node.type !== "file" &&
                (node.type === "folder" || node.type === "directory" || (Array.isArray(node.children) && node.children.length > 0));
            const isExpanded = expandedFolders.has(node.path);
            const isSelected = selectedFile?.path === node.path;
            const impColor = !isFolder ? getImportanceBadge(node.importance) : "";

            return (
                <div key={node.path}>
                    <button
                        type="button"
                        className={`w-full flex items-center gap-1.5 py-1 px-2 rounded text-left text-sm transition-colors ${
                            isSelected
                                ? "bg-accent-50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-400"
                                : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        }`}
                        style={{ paddingLeft: `${8 + depth * 16}px` }}
                        onClick={() => {
                            if (isFolder) toggleFolder(node.path);
                            else openFile(node, null);
                        }}
                        title={node.path}
                    >
                        {isFolder ? (
                            <>
                                {isExpanded ? <ChevronDown size={13} className="shrink-0 text-neutral-400" /> : <ChevronRight size={13} className="shrink-0 text-neutral-400" />}
                                {isExpanded ? <FolderOpen size={15} className="shrink-0 text-amber-500" /> : <Folder size={15} className="shrink-0 text-amber-500" />}
                            </>
                        ) : (
                            <>
                                <span className="w-3.5 shrink-0" />
                                <FileCode size={15} className={`shrink-0 ${impColor || "text-blue-500"}`} />
                            </>
                        )}

                        <span className="truncate text-xs">{node.name || node.path.split("/").pop()}</span>

                        {!isFolder && node.importance === "high" && (
                            <Star size={10} className="shrink-0 text-amber-500 ml-auto" />
                        )}
                    </button>

                    {isFolder && isExpanded && node.children?.length > 0 && (
                        <div>{renderNodes(node.children, depth + 1)}</div>
                    )}
                </div>
            );
        });
    }

    const language = selectedFile ? getHljsLanguage(selectedFile) : null;
    const lineCount = fileContent ? fileContent.split("\n").length : 0;

    const mentorExplainQs = selectedFile
        ? (() => {
            const qs = new URLSearchParams({ file: selectedFile.path });
            if (highlightedRange?.start) {
                qs.set("startLine", String(highlightedRange.start));
                qs.set("endLine", String(highlightedRange.end || highlightedRange.start));
            }
            return qs.toString();
        })()
        : "";

    return (
        <RepositoryLayout>
            <div className="flex h-full overflow-hidden">
                {/* File tree panel */}
                <div className="w-72 shrink-0 border-r border-neutral-200 dark:border-neutral-800 flex flex-col bg-white dark:bg-neutral-950">
                    <div className="flex items-center justify-between px-3 py-2.5 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
                        <div className="flex items-center gap-2">
                            <Folder size={15} className="text-neutral-500" />
                            <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Repository files</span>
                        </div>
                        <div className="flex items-center gap-1">
                            <span className="text-xs text-neutral-400">{totalFiles.toLocaleString()}</span>
                            <button
                                type="button"
                                className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 transition-colors"
                                title="Refresh tree"
                                onClick={() => setRefreshKey((v) => v + 1)}
                                disabled={loading}
                            >
                                <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
                            </button>
                        </div>
                    </div>

                    <div className="px-3 py-2 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
                        <div className="flex items-center gap-2 bg-neutral-100 dark:bg-neutral-800 rounded-lg px-2.5 py-1.5">
                            <Search size={13} className="text-neutral-400 shrink-0" />
                            <input
                                type="text"
                                value={search}
                                onChange={(event) => setSearch(event.target.value)}
                                placeholder="Search files..."
                                aria-label="Search repository files"
                                className="flex-1 bg-transparent text-xs text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 dark:placeholder-neutral-500 outline-none"
                            />
                            {search && (
                                <button
                                    type="button"
                                    onClick={() => setSearch("")}
                                    className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-300"
                                >
                                    <X size={13} />
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto py-1">
                        {loading ? (
                            <div className="flex items-center justify-center gap-2 py-12 text-neutral-500 dark:text-neutral-400">
                                <LoaderCircle size={18} className="animate-spin" />
                                <span className="text-xs">Loading files...</span>
                            </div>
                        ) : treeError ? (
                            <div className="p-4 text-center">
                                <AlertCircle size={22} className="mx-auto mb-2 text-red-500" />
                                <p className="text-xs text-neutral-600 dark:text-neutral-400 mb-2">{treeError}</p>
                                <button type="button" className="btn-secondary text-xs" onClick={() => setRefreshKey((v) => v + 1)}>
                                    Try again
                                </button>
                            </div>
                        ) : tree.length > 0 ? (
                            renderNodes(tree)
                        ) : (
                            <div className="p-4 text-center">
                                <Folder size={22} className="mx-auto mb-2 text-neutral-400" />
                                <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">No files found</p>
                                <p className="text-xs text-neutral-500 mt-1">
                                    {search ? "Try a different search term." : "Run analysis to index the repository."}
                                </p>
                            </div>
                        )}
                    </div>
                </div>

                {/* File viewer */}
                <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-neutral-950">
                    {/* Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 shrink-0 min-h-[44px]">
                        {selectedFile ? (
                            <>
                                <div className="flex items-center gap-2 min-w-0">
                                    <FileCode size={15} className="text-blue-500 shrink-0" />
                                    <code className="text-xs text-neutral-700 dark:text-neutral-300 truncate" title={selectedFile.path}>
                                        {selectedFile.path}
                                    </code>
                                    {selectedFile.language && (
                                        <span className="badge bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 shrink-0">
                                            {selectedFile.language}
                                        </span>
                                    )}
                                    {highlightedRange?.start && (
                                        <span className="badge bg-accent-50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-400 shrink-0">
                                            Lines {highlightedRange.start}
                                            {highlightedRange.end && highlightedRange.end !== highlightedRange.start ? `–${highlightedRange.end}` : ""}
                                        </span>
                                    )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <Link
                                        to={`/repositories/${repositoryId}/mentor?${mentorExplainQs}`}
                                        className="btn-primary text-xs py-1 px-2.5"
                                        title="Explain this file or highlighted lines in AI Mentor"
                                    >
                                        <Sparkles size={12} />
                                        Explain with Mentor
                                    </Link>
                                    {fileContent && (
                                        <button
                                            type="button"
                                            onClick={copyContent}
                                            className="flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors px-2 py-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                        >
                                            {copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={clearSelection}
                                        className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
                                        aria-label="Close file preview"
                                    >
                                        <X size={15} />
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div className="flex items-center gap-2">
                                <FileText size={15} className="text-neutral-400" />
                                <span className="text-xs text-neutral-500 dark:text-neutral-400">Select a file to preview</span>
                            </div>
                        )}
                    </div>

                    {/* Symbols quick-jump strip */}
                    {selectedFile && fileSymbols.length > 0 && (
                        <div className="px-4 py-1.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/40 flex items-center gap-1.5 overflow-x-auto shrink-0">
                            <span className="text-[11px] font-medium text-neutral-400 flex items-center gap-1 shrink-0 mr-1">
                                <Code2 size={12} /> Symbols:
                            </span>
                            {fileSymbols.slice(0, 25).map((sym) => (
                                <button
                                    key={sym._id || `${sym.name}-${sym.startLine}`}
                                    type="button"
                                    onClick={() => setHighlightedRange({ start: sym.startLine, end: sym.endLine })}
                                    className="text-[11px] font-mono px-2 py-0.5 rounded bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:border-accent-400 shrink-0"
                                    title={`${sym.type} (${sym.startLine}-${sym.endLine})`}
                                >
                                    {sym.name}
                                </button>
                            ))}
                        </div>
                    )}

                    {/* File content */}
                    <div ref={codeContainerRef} className="flex-1 overflow-auto">
                        {!selectedFile ? (
                            <div className="flex flex-col items-center justify-center h-full gap-3 text-neutral-400 dark:text-neutral-500">
                                <FileCode size={40} />
                                <div className="text-center">
                                    <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">No file selected</p>
                                    <p className="text-xs text-neutral-500 mt-1">Choose a file from the tree to view its contents.</p>
                                </div>
                            </div>
                        ) : fileLoading ? (
                            <div className="flex items-center justify-center gap-2 h-32 text-neutral-500">
                                <LoaderCircle size={18} className="animate-spin" />
                                <span className="text-sm">Loading file contents...</span>
                            </div>
                        ) : fileContent ? (
                            <div className="text-xs font-mono">
                                <SyntaxHighlighter
                                    language={language || "text"}
                                    style={isDark ? atomOneDark : githubGist}
                                    showLineNumbers
                                    wrapLines
                                    lineProps={(lineNumber) => {
                                        const isHighlighted =
                                            highlightedRange &&
                                            lineNumber >= highlightedRange.start &&
                                            lineNumber <= (highlightedRange.end || highlightedRange.start);
                                        return {
                                            "data-line-number": lineNumber,
                                            style: isHighlighted
                                                ? {
                                                    display: "block",
                                                    backgroundColor: isDark ? "rgba(99, 102, 241, 0.18)" : "rgba(99, 102, 241, 0.12)",
                                                    borderLeft: "3px solid #6366f1",
                                                    paddingLeft: "6px",
                                                }
                                                : { display: "block" },
                                        };
                                    }}
                                    lineNumberStyle={{
                                        color: isDark ? "#4b5563" : "#9ca3af",
                                        fontSize: "11px",
                                        userSelect: "none",
                                        paddingRight: "12px",
                                    }}
                                    customStyle={{
                                        margin: 0,
                                        padding: "16px",
                                        background: "transparent",
                                        fontSize: "12px",
                                        lineHeight: "1.6",
                                    }}
                                    codeTagProps={{ style: { fontFamily: "JetBrains Mono, Fira Code, monospace" } }}
                                >
                                    {fileContent}
                                </SyntaxHighlighter>
                            </div>
                        ) : (
                            <div className="p-4 text-center">
                                <AlertCircle size={22} className="mx-auto mb-2 text-red-500" />
                                <p className="text-sm text-neutral-600 dark:text-neutral-400">Could not load file content.</p>
                            </div>
                        )}
                    </div>

                    {/* Footer */}
                    {selectedFile && !fileLoading && fileContent && (
                        <div className="flex items-center gap-4 px-4 py-1.5 border-t border-neutral-200 dark:border-neutral-800 shrink-0 bg-neutral-50 dark:bg-neutral-900/50">
                            <span className="text-xs text-neutral-500">{lineCount.toLocaleString()} lines</span>
                            {selectedFile.size > 0 && (
                                <span className="text-xs text-neutral-500">{(selectedFile.size / 1024).toFixed(1)} KB</span>
                            )}
                            {selectedFile.parseStatus && (
                                <span className="text-xs text-neutral-400">
                                    Parse: {selectedFile.parseStatus}
                                    {selectedFile.parserCapability && selectedFile.parserCapability !== "none"
                                        ? ` (${selectedFile.parserCapability})`
                                        : ""}
                                </span>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </RepositoryLayout>
    );
}

export default ExplorerPage;
