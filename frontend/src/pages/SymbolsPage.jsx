import { useEffect, useMemo, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
    Code2,
    Search,
    LoaderCircle,
    ChevronLeft,
    ChevronRight,
    RefreshCw,
    FileCode2,
    Braces,
    Layers3,
    CheckCircle2,
    ExternalLink,
    Copy,
    Check,
    X,
    Filter,
} from 'lucide-react';
import toast from 'react-hot-toast';

import { repositoryApi } from '../api/repositoryApi.js';
import RepositoryLayout from '../components/RepositoryLayout.jsx';

const PAGE_LIMIT = 50;

const SYMBOL_TYPES = [
    { label: 'All symbols', value: 'all' },
    { label: 'Functions', value: 'function' },
    { label: 'Classes', value: 'class' },
    { label: 'Methods', value: 'method' },
    { label: 'Interfaces', value: 'interface' },
    { label: 'Types', value: 'type_alias' },
    { label: 'Variables', value: 'variable' },
];

function getSymbolType(symbol) {
    return String(symbol.type || 'unknown').toLowerCase();
}

function getTypeIcon(type) {
    if (type.includes('class')) return Layers3;
    if (type.includes('method')) return Braces;
    if (type.includes('interface') || type.includes('type')) return Braces;
    return Code2;
}

function formatType(type) {
    if (!type) return 'Unknown';
    return type
        .replace(/[_-]/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase());
}

export default function SymbolsPage() {
    const { repositoryId } = useParams();

    const [symbols, setSymbols] = useState([]);
    const [pagination, setPagination] = useState({
        page: 1,
        limit: PAGE_LIMIT,
        total: 0,
        totalPages: 1,
    });
    const [search, setSearch] = useState('');
    const [activeFilter, setActiveFilter] = useState('all');
    const [selectedFile, setSelectedFile] = useState('');
    const [availableFiles, setAvailableFiles] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [selectedSymbol, setSelectedSymbol] = useState(null);
    const [copiedSignature, setCopiedSignature] = useState(false);

    const loadSymbols = useCallback(async (page = 1) => {
        try {
            setLoading(true);
            setError(false);

            // Try dedicated symbols endpoint first
            let result;
            try {
                const response = await repositoryApi.getSymbols(repositoryId, {
                    page,
                    limit: PAGE_LIMIT,
                    search: search.trim() || undefined,
                    type: activeFilter !== 'all' ? activeFilter : undefined,
                    filePath: selectedFile || undefined,
                });
                result = response.data?.data;
            } catch {
                // Fallback to architecture endpoint if backend doesn't have /symbols
                const fallbackRes = await repositoryApi.getArchitecture(repositoryId, {
                    page,
                    limit: PAGE_LIMIT,
                });
                const archData = fallbackRes.data?.data;
                result = {
                    items: archData?.symbols?.items || [],
                    pagination: archData?.symbols?.pagination || { page: 1, limit: PAGE_LIMIT, total: 0, totalPages: 1 },
                    filePaths: [],
                };
            }

            const items = Array.isArray(result?.items) ? result.items : [];
            setSymbols(items);
            if (result?.filePaths?.length) {
                setAvailableFiles(result.filePaths);
            } else if (items.length) {
                setAvailableFiles(prev => Array.from(new Set([...prev, ...items.map(s => s.filePath).filter(Boolean)])));
            }

            setPagination(result?.pagination || {
                page,
                limit: PAGE_LIMIT,
                total: items.length,
                totalPages: 1,
            });
        } catch (err) {
            setError(true);
            toast.error(
                err.response?.data?.error?.message ||
                err.friendlyMessage ||
                'Unable to load code symbols.'
            );
        } finally {
            setLoading(false);
        }
    }, [repositoryId, search, activeFilter, selectedFile]);

    useEffect(() => {
        const timeout = setTimeout(() => {
            loadSymbols(1);
        }, search ? 300 : 0);
        return () => clearTimeout(timeout);
    }, [loadSymbols, search, activeFilter, selectedFile]);

    const changePage = (nextPage) => {
        if (nextPage < 1 || nextPage > pagination.totalPages || nextPage === pagination.page) return;
        loadSymbols(nextPage);
    };

    const copySignature = async (text) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedSignature(true);
            setTimeout(() => setCopiedSignature(false), 2000);
        } catch {
            toast.error('Failed to copy signature.');
        }
    };

    const exportedCount = useMemo(() => {
        return symbols.filter(s => s.exported).length;
    }, [symbols]);

    const uniqueFileCount = useMemo(() => {
        return new Set(symbols.map(s => s.filePath).filter(Boolean)).size;
    }, [symbols]);

    return (
        <RepositoryLayout>
            <div className="max-w-6xl mx-auto p-6 space-y-6">
                {/* Heading */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <p className="text-xs font-semibold tracking-widest text-neutral-400 dark:text-neutral-500 uppercase mb-1">
                            Code understanding
                        </p>
                        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
                            Code Symbols
                        </h1>
                        <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
                            Explore functions, classes, methods, and interfaces extracted by tree-sitter.
                        </p>
                    </div>

                    <button
                        onClick={() => loadSymbols(pagination.page)}
                        disabled={loading}
                        className="btn-secondary"
                    >
                        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                        Refresh
                    </button>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="card p-4 flex items-center gap-3">
                        <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400">
                            <Code2 size={18} />
                        </div>
                        <div>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">Total extracted symbols</p>
                            <p className="text-lg font-bold text-neutral-900 dark:text-neutral-100">
                                {pagination.total.toLocaleString()}
                            </p>
                        </div>
                    </div>

                    <div className="card p-4 flex items-center gap-3">
                        <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950/30 text-purple-600 dark:text-purple-400">
                            <FileCode2 size={18} />
                        </div>
                        <div>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">Files containing symbols</p>
                            <p className="text-lg font-bold text-neutral-900 dark:text-neutral-100">
                                {availableFiles.length || uniqueFileCount}
                            </p>
                        </div>
                    </div>

                    <div className="card p-4 flex items-center gap-3">
                        <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 size={18} />
                        </div>
                        <div>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">Exported on this page</p>
                            <p className="text-lg font-bold text-neutral-900 dark:text-neutral-100">
                                {exportedCount}
                            </p>
                        </div>
                    </div>
                </div>

                {/* Controls */}
                <div className="card p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                        {/* Search input */}
                        <div className="flex-1 min-w-[240px] flex items-center gap-2 bg-neutral-100 dark:bg-neutral-800 rounded-lg px-3 py-2">
                            <Search size={15} className="text-neutral-400 shrink-0" />
                            <input
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder="Search symbol name, signature, or file..."
                                className="flex-1 bg-transparent text-sm text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 outline-none"
                            />
                            {search && (
                                <button onClick={() => setSearch('')} className="text-neutral-400 hover:text-neutral-600">
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        {/* File filter */}
                        {availableFiles.length > 0 && (
                            <div className="flex items-center gap-1.5 min-w-[200px]">
                                <Filter size={14} className="text-neutral-400 shrink-0" />
                                <select
                                    value={selectedFile}
                                    onChange={(e) => setSelectedFile(e.target.value)}
                                    className="input-base text-xs py-2"
                                >
                                    <option value="">All files ({availableFiles.length})</option>
                                    {availableFiles.map((f) => (
                                        <option key={f} value={f}>
                                            {f}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}
                    </div>

                    {/* Type Filter Pills */}
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-neutral-100 dark:border-neutral-800">
                        {SYMBOL_TYPES.map((f) => (
                            <button
                                key={f.value}
                                onClick={() => setActiveFilter(f.value)}
                                className={`text-xs px-3 py-1.5 rounded-lg font-medium transition-colors ${
                                    activeFilter === f.value
                                        ? 'bg-accent-600 text-white'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                                }`}
                            >
                                {f.label}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Symbols List */}
                <div className="space-y-3">
                    {loading ? (
                        <div className="card p-12 flex flex-col items-center justify-center gap-3 text-neutral-500">
                            <LoaderCircle size={24} className="animate-spin text-accent-500" />
                            <p className="text-sm">Discovering code symbols...</p>
                        </div>
                    ) : error ? (
                        <div className="card p-8 text-center space-y-3">
                            <Code2 size={32} className="mx-auto text-red-500" />
                            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Unable to load symbols</h3>
                            <p className="text-sm text-neutral-500 max-w-md mx-auto">
                                Bodhi could not retrieve symbols from the backend. Verify that repository analysis completed.
                            </p>
                            <button className="btn-primary" onClick={() => loadSymbols(1)}>
                                Try again
                            </button>
                        </div>
                    ) : symbols.length === 0 ? (
                        <div className="card p-12 text-center space-y-3">
                            <Search size={32} className="mx-auto text-neutral-400" />
                            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">No matching symbols</h3>
                            <p className="text-sm text-neutral-500 max-w-md mx-auto">
                                {search || activeFilter !== 'all' || selectedFile
                                    ? 'No symbols matched your query or filters. Try clearing them.'
                                    : 'No symbols have been extracted for this repository yet. Run analysis to extract symbols.'}
                            </p>
                            {(search || activeFilter !== 'all' || selectedFile) && (
                                <button
                                    className="btn-secondary"
                                    onClick={() => {
                                        setSearch('');
                                        setActiveFilter('all');
                                        setSelectedFile('');
                                    }}
                                >
                                    Clear all filters
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 gap-2.5">
                            {symbols.map((symbol) => {
                                const SymbolIcon = getTypeIcon(getSymbolType(symbol));
                                const isSelected = selectedSymbol?._id === symbol._id;

                                return (
                                    <div
                                        key={symbol._id}
                                        className={`card p-4 transition-all hover:border-neutral-300 dark:hover:border-neutral-700 cursor-pointer ${
                                            isSelected ? 'border-accent-500 ring-1 ring-accent-500' : ''
                                        }`}
                                        onClick={() => setSelectedSymbol(isSelected ? null : symbol)}
                                    >
                                        <div className="flex flex-wrap items-start justify-between gap-3">
                                            <div className="flex items-start gap-3 min-w-0">
                                                <div className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 shrink-0 mt-0.5">
                                                    <SymbolIcon size={16} />
                                                </div>

                                                <div className="min-w-0">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className="font-mono text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                                                            {symbol.name || 'Unnamed'}
                                                        </span>
                                                        <span className="badge bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400">
                                                            {formatType(symbol.type)}
                                                        </span>
                                                        {symbol.exported && (
                                                            <span className="badge bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400">
                                                                Exported
                                                            </span>
                                                        )}
                                                        {symbol.language && (
                                                            <span className="text-xs text-neutral-400 font-mono">
                                                                {symbol.language}
                                                            </span>
                                                        )}
                                                    </div>

                                                    {symbol.signature && (
                                                        <code className="block text-xs font-mono text-neutral-600 dark:text-neutral-300 mt-1 bg-neutral-50 dark:bg-neutral-900/50 p-1.5 rounded border border-neutral-100 dark:border-neutral-800 break-all">
                                                            {symbol.signature}
                                                        </code>
                                                    )}

                                                    <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                                                        <span className="flex items-center gap-1 truncate" title={symbol.filePath}>
                                                            <FileCode2 size={12} className="shrink-0" />
                                                            {symbol.filePath}
                                                        </span>
                                                        {symbol.startLine != null && (
                                                            <span>
                                                                Lines {symbol.startLine}
                                                                {symbol.endLine != null && symbol.endLine !== symbol.startLine ? `–${symbol.endLine}` : ''}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Action buttons */}
                                            <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                                                {symbol.signature && (
                                                    <button
                                                        onClick={() => copySignature(symbol.signature)}
                                                        className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-colors"
                                                        title="Copy signature"
                                                    >
                                                        {copiedSignature ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                                                    </button>
                                                )}
                                                <Link
                                                    to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(symbol.filePath)}&line=${symbol.startLine || 1}`}
                                                    className="btn-secondary text-xs py-1 px-2.5"
                                                    title="Open file in Explorer"
                                                >
                                                    <ExternalLink size={12} />
                                                    View in file
                                                </Link>
                                            </div>
                                        </div>

                                        {/* Expanded details */}
                                        {isSelected && (
                                            <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800 text-xs space-y-2">
                                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-neutral-600 dark:text-neutral-400">
                                                    <div>
                                                        <span className="font-medium text-neutral-800 dark:text-neutral-200">File: </span>
                                                        {symbol.filePath}
                                                    </div>
                                                    <div>
                                                        <span className="font-medium text-neutral-800 dark:text-neutral-200">Line: </span>
                                                        {symbol.startLine} - {symbol.endLine}
                                                    </div>
                                                    <div>
                                                        <span className="font-medium text-neutral-800 dark:text-neutral-200">Exported: </span>
                                                        {symbol.exported ? 'Yes' : 'No'}
                                                    </div>
                                                    <div>
                                                        <span className="font-medium text-neutral-800 dark:text-neutral-200">Language: </span>
                                                        {symbol.language}
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Pagination */}
                {pagination.totalPages > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                        <span className="text-xs text-neutral-500">
                            Page {pagination.page} of {pagination.totalPages} ({pagination.total.toLocaleString()} symbols)
                        </span>

                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => changePage(pagination.page - 1)}
                                disabled={pagination.page <= 1 || loading}
                                className="btn-secondary text-xs py-1.5 px-3"
                            >
                                <ChevronLeft size={14} />
                                Previous
                            </button>
                            <button
                                onClick={() => changePage(pagination.page + 1)}
                                disabled={pagination.page >= pagination.totalPages || loading}
                                className="btn-secondary text-xs py-1.5 px-3"
                            >
                                Next
                                <ChevronRight size={14} />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </RepositoryLayout>
    );
}
