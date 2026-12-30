
import { useCallback, useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
    Play,
    GitBranch,
    LoaderCircle,
    FileCode2,
    Folder,
    Code2,
    Network,
    Star,
    CheckCircle2,
    AlertCircle,
    RefreshCw,
    ExternalLink,
    FolderTree,
    Sparkles,
} from 'lucide-react';
import toast from 'react-hot-toast';

import { repositoryApi } from '../api/repositoryApi';
import RepositoryLayout from '../components/RepositoryLayout';
import { analysisApi } from '../api/analysisApi';

const ACTIVE_STATUSES = new Set(['queued', 'processing']);

const POLL_INTERVAL_MS = 10_000;
const MAX_RETRY_INTERVAL_MS = 60_000;

function getRetryDelayMs(error, fallbackDelay) {
    const retryAfter = error?.response?.headers?.['retry-after'];

    if (retryAfter) {
        const seconds = Number(retryAfter);

        if (Number.isFinite(seconds) && seconds > 0) {
            return seconds * 1000;
        }

        const retryDate = Date.parse(retryAfter);

        if (!Number.isNaN(retryDate)) {
            return Math.max(1000, retryDate - Date.now());
        }
    }

    return fallbackDelay;
}

function ProgressBar({ progress }) {
    return (
        <div className="w-full h-2 bg-neutral-200 dark:bg-neutral-700 rounded-full overflow-hidden my-4">
            <div
                className="h-full bg-accent-500 rounded-full transition-all duration-500 ease-out"
                style={{ width: `${Math.min(100, progress || 0)}%` }}
            />
        </div>
    );
}

function StatCard({ icon: Icon, label, value }) {
    return (
        <article className="card p-4 flex items-center gap-3">
            <div className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 shrink-0">
                <Icon size={18} className="text-neutral-600 dark:text-neutral-400" />
            </div>
            <div className="min-w-0">
                <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{label}</p>
                <p className="text-lg font-semibold text-neutral-900 dark:text-neutral-100 leading-tight">
                    {typeof value === 'number' ? value.toLocaleString() : value || '—'}
                </p>
            </div>
        </article>
    );
}

export default function DashboardPage() {
    const { repositoryId } = useParams();

    const [repository, setRepository] = useState(null);
    const [latestJob, setLatestJob] = useState(null);
    const [loading, setLoading] = useState(true);
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState('');
    const [refreshing, setRefreshing] = useState(false);

    const loadRepository = useCallback(async (showLoader = false) => {
        try {
            if (showLoader) setRefreshing(true);

            const response = await repositoryApi.get(repositoryId);
            const data = response.data.data;

            setRepository(data.repository || null);
            setLatestJob(data.latestJob || null);
            setError('');

            return { ok: true };
        } catch (err) {
            setError(
                err.response?.data?.error?.message ||
                err.response?.data?.message ||
                err.friendlyMessage ||
                'Unable to load repository.'
            );

            return {
                ok: false,
                retryAfterMs: getRetryDelayMs(
                    err,
                    POLL_INTERVAL_MS
                ),
            };
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [repositoryId]);

    // Initial repository load.
    useEffect(() => {
        const timer = setTimeout(() => {
            loadRepository(true);
        }, 0);
        return () => clearTimeout(timer);
    }, [loadRepository]);

    // Poll repository status only while analysis is active.
    useEffect(() => {
        if (!latestJob || !ACTIVE_STATUSES.has(latestJob.status)) {
            return undefined;
        }

        let cancelled = false;
        let timeoutId = null;
        let retryDelay = POLL_INTERVAL_MS;

        const scheduleNextPoll = (delay) => {
            if (cancelled) return;

            timeoutId = setTimeout(pollRepository, delay);
        };

        const pollRepository = async () => {
            if (cancelled) return;

            const result = await loadRepository();

            if (cancelled) return;

            if (result.ok) {
                retryDelay = POLL_INTERVAL_MS;
                scheduleNextPoll(POLL_INTERVAL_MS);
            } else {
                retryDelay = Math.min(
                    Math.max(retryDelay * 2, POLL_INTERVAL_MS),
                    MAX_RETRY_INTERVAL_MS
                );

                scheduleNextPoll(
                    Math.max(result.retryAfterMs || 0, retryDelay)
                );
            }
        };

        scheduleNextPoll(POLL_INTERVAL_MS);

        return () => {
            cancelled = true;

            if (timeoutId) {
                clearTimeout(timeoutId);
            }
        };
    }, [latestJob, loadRepository]);

    async function handleStartAnalysis(force = false) {
        try {
            setStarting(true);

            const response = await analysisApi.startAnalysis(repositoryId, force);
            const data = response.data.data;

            if (data.job) {
                setLatestJob(data.job);
            }

            if (data.reused) {
                toast.success('Repository analysis is already completed.');
            } else if (data.alreadyRunning) {
                toast.success('Analysis is already running.');
            } else {
                toast.success('Repository analysis started.');
            }

            await loadRepository();
        } catch (err) {
            toast.error(
                err.response?.data?.error?.message ||
                err.response?.data?.message ||
                err.friendlyMessage ||
                'Could not start analysis.'
            );
        } finally {
            setStarting(false);
        }
    }

    if (loading) {
        return (
            <RepositoryLayout>
                <div className="flex flex-col items-center justify-center gap-3 py-24 text-neutral-500 dark:text-neutral-400">
                    <LoaderCircle className="animate-spin" size={28} />
                    <p className="text-sm">Loading repository...</p>
                </div>
            </RepositoryLayout>
        );
    }

    if (error && !repository) {
        return (
            <RepositoryLayout>
                <div className="flex flex-col items-center justify-center gap-4 py-24 text-center">
                    <AlertCircle size={28} className="text-red-500" />
                    <p className="text-neutral-600 dark:text-neutral-400">{error}</p>
                    <div className="flex gap-3">
                        <button className="btn-secondary" onClick={() => loadRepository(true)}>
                            Try again
                        </button>
                        <Link className="btn-secondary" to="/">Back to home</Link>
                    </div>
                </div>
            </RepositoryLayout>
        );
    }

    if (!repository) return null;

    const stats = latestJob?.stats || {};
    const analysisStatus = latestJob?.status || repository.indexingStatus || 'pending';
    const isActive = ACTIVE_STATUSES.has(analysisStatus);
    const isCompleted = analysisStatus === 'completed';
    const isFailed = analysisStatus === 'failed';

    const statusConfig = {
        completed: { label: 'Analysis complete', color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800' },
        processing: { label: 'Analysis in progress', color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800' },
        queued: { label: 'Analysis queued', color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800' },
        failed: { label: 'Analysis failed', color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800' },
        pending: { label: 'Not analyzed', color: 'text-neutral-500 dark:text-neutral-400', bg: 'bg-neutral-50 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-700' },
    };

    const sc = statusConfig[analysisStatus] || statusConfig.pending;

    const languages = repository.languages ? Object.entries(repository.languages) : [];
    const techStack = repository.technologyStack || {};

    return (
        <RepositoryLayout repositoryName={repository.fullName || repository.name}>
            <div className="max-w-5xl mx-auto space-y-6 p-6">

                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                        <p className="text-xs font-semibold tracking-widest text-neutral-400 dark:text-neutral-500 uppercase mb-1">
                            Repository workspace
                        </p>
                        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100 truncate">
                            {repository.fullName || repository.name || 'Repository'}
                        </h1>
                        {repository.description && (
                            <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400 max-w-2xl">
                                {repository.description}
                            </p>
                        )}
                        <div className="flex flex-wrap items-center gap-3 mt-2">
                            {repository.primaryLanguage && (
                                <span className="badge bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                                    {repository.primaryLanguage}
                                </span>
                            )}
                            {repository.stars > 0 && (
                                <span className="badge bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400">
                                    <Star size={12} className="fill-current" />
                                    {repository.stars.toLocaleString()}
                                </span>
                            )}
                            {repository.repoUrl && (
                                <a
                                    href={repository.repoUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="badge bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-accent-600 dark:hover:text-accent-400 transition-colors"
                                >
                                    <ExternalLink size={12} />
                                    View on GitHub
                                </a>
                            )}
                        </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            className="btn-secondary"
                            onClick={() => loadRepository(true)}
                            disabled={refreshing}
                        >
                            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
                            Refresh
                        </button>
                    </div>
                </div>

                {/* Analysis card */}
                <div className={`card border p-5 ${sc.bg}`}>
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                            {isCompleted ? (
                                <CheckCircle2 size={22} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : isFailed ? (
                                <AlertCircle size={22} className="text-red-500 shrink-0" />
                            ) : isActive ? (
                                <LoaderCircle size={22} className={`animate-spin ${sc.color} shrink-0`} />
                            ) : (
                                <GitBranch size={22} className="text-neutral-500 shrink-0" />
                            )}
                            <div>
                                <p className={`font-semibold ${sc.color}`}>{sc.label}</p>
                                {isActive && latestJob && (
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                                        {latestJob.currentStage?.replace(/_/g, ' ')} · {latestJob.progress || 0}%
                                    </p>
                                )}
                                {isFailed && latestJob?.error && (
                                    <p className="text-xs text-red-500 mt-0.5">
                                        {latestJob.error.message || 'Analysis failed'}
                                    </p>
                                )}
                                {isCompleted && repository.lastIndexedAt && (
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                                        Last indexed {new Date(repository.lastIndexedAt).toLocaleDateString()}
                                    </p>
                                )}
                            </div>
                        </div>

                        <div className="flex gap-2">
                            {!isActive && !isCompleted && (
                                <button
                                    className="btn-primary"
                                    onClick={() => handleStartAnalysis(false)}
                                    disabled={starting}
                                >
                                    {starting ? (
                                        <><LoaderCircle size={14} className="animate-spin" /> Starting...</>
                                    ) : (
                                        <><Play size={14} /> Start analysis</>
                                    )}
                                </button>
                            )}
                            {isCompleted && (
                                <button
                                    className="btn-secondary"
                                    onClick={() => handleStartAnalysis(true)}
                                    disabled={starting}
                                >
                                    {starting ? (
                                        <><LoaderCircle size={14} className="animate-spin" /> Starting...</>
                                    ) : (
                                        <><RefreshCw size={14} /> Reanalyze</>
                                    )}
                                </button>
                            )}
                            {isFailed && (
                                <button
                                    className="btn-primary"
                                    onClick={() => handleStartAnalysis(true)}
                                    disabled={starting}
                                >
                                    {starting ? (
                                        <><LoaderCircle size={14} className="animate-spin" /> Retrying...</>
                                    ) : (
                                        <><RefreshCw size={14} /> Retry analysis</>
                                    )}
                                </button>
                            )}
                        </div>
                    </div>

                    {isActive && latestJob && (
                        <ProgressBar progress={latestJob.progress} />
                    )}
                </div>

                {/* Repository stats grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <StatCard icon={FileCode2} label="Total files" value={repository.totalFiles} />
                    <StatCard icon={Folder} label="Total folders" value={repository.totalFolders} />
                    <StatCard icon={Star} label="GitHub stars" value={repository.stars} />
                    <StatCard icon={GitBranch} label="Branch" value={repository.defaultBranch || 'main'} />
                </div>

                {/* Analysis stats */}
                {latestJob?.stats && Object.keys(stats).length > 0 && (
                    <div>
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">Analysis results</h2>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                            <StatCard icon={FileCode2} label="Files discovered" value={stats.filesDiscovered ?? 0} />
                            <StatCard icon={Code2} label="Files parsed" value={stats.filesParsed ?? 0} />
                            <StatCard icon={AlertCircle} label="Parse failures" value={stats.filesFailed ?? 0} />
                            <StatCard icon={Code2} label="Symbols extracted" value={stats.symbolsExtracted ?? 0} />
                            <StatCard icon={Network} label="Relationships" value={stats.relationshipsExtracted ?? 0} />
                        </div>
                    </div>
                )}

                {/* Languages */}
                {languages.length > 0 && (
                    <div className="card p-5">
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">Language distribution</h2>
                        <div className="flex flex-wrap gap-2">
                            {languages.map(([lang, count]) => (
                                <span key={lang} className="badge bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                                    {lang}: {count.toLocaleString()}
                                </span>
                            ))}
                        </div>
                    </div>
                )}

                {/* Technology stack */}
                {(techStack.frameworks?.length > 0 || techStack.libraries?.length > 0) && (
                    <div className="card p-5">
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">Technology stack</h2>
                        <div className="space-y-3">
                            {techStack.frameworks?.length > 0 && (
                                <div>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-1.5">Frameworks</p>
                                    <div className="flex flex-wrap gap-2">
                                        {techStack.frameworks.map((f) => (
                                            <span key={f} className="badge bg-accent-50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-400">{f}</span>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {techStack.libraries?.length > 0 && (
                                <div>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-1.5">Libraries</p>
                                    <div className="flex flex-wrap gap-2">
                                        {techStack.libraries.slice(0, 20).map((l) => (
                                            <span key={l} className="badge bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400">{l}</span>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Entry points */}
                {repository.entryPoints?.length > 0 && (
                    <div className="card p-5">
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">Detected entry points</h2>
                        <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                            {repository.entryPoints.slice(0, 8).map((ep) => (
                                <Link
                                    key={`${ep.kind}-${ep.path}`}
                                    to={`/repositories/${repositoryId}/explorer?file=${encodeURIComponent(ep.path)}${ep.line ? `&line=${ep.line}` : ''}`}
                                    className="py-2.5 flex items-center justify-between gap-3 hover:bg-neutral-50 dark:hover:bg-neutral-800/40 px-2 rounded transition-colors"
                                >
                                    <div className="min-w-0">
                                        <code className="text-xs text-neutral-800 dark:text-neutral-200 font-semibold">{ep.path}</code>
                                        {ep.evidence && (
                                            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">{ep.evidence}</p>
                                        )}
                                    </div>
                                    <span className="badge bg-accent-50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-400 shrink-0">
                                        {ep.kind?.replace(/_/g, ' ')}
                                    </span>
                                </Link>
                            ))}
                        </div>
                    </div>
                )}

                {/* Indexing report */}
                {repository.indexingReport && (
                    <div className="card p-5">
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">Indexing coverage report</h2>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                            <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-800/50">
                                <p className="text-neutral-500">Parsed</p>
                                <p className="font-semibold text-neutral-900 dark:text-neutral-100">{repository.indexingReport.filesParsed ?? 0}</p>
                            </div>
                            <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-800/50">
                                <p className="text-neutral-500">Code chunks</p>
                                <p className="font-semibold text-neutral-900 dark:text-neutral-100">{repository.indexingReport.chunksCreated ?? 0}</p>
                            </div>
                            <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-800/50">
                                <p className="text-neutral-500">Skipped</p>
                                <p className="font-semibold text-neutral-900 dark:text-neutral-100">{repository.indexingReport.filesSkipped ?? 0}</p>
                            </div>
                            <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-800/50">
                                <p className="text-neutral-500">Unsupported</p>
                                <p className="font-semibold text-neutral-900 dark:text-neutral-100">{repository.indexingReport.filesUnsupported ?? 0}</p>
                            </div>
                            <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-800/50">
                                <p className="text-neutral-500">Failed</p>
                                <p className="font-semibold text-neutral-900 dark:text-neutral-100">{repository.indexingReport.filesFailed ?? 0}</p>
                            </div>
                        </div>
                    </div>
                )}

                {/* Important files */}
                {repository.importantFiles?.length > 0 && (
                    <div className="card p-5">
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">Important files</h2>
                        <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                            {repository.importantFiles.slice(0, 10).map((file) => (
                                <div key={file.path} className="py-2.5 flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <FileCode2 size={15} className="text-neutral-400 shrink-0" />
                                        <code className="text-xs text-neutral-700 dark:text-neutral-300 truncate">{file.path}</code>
                                    </div>
                                    <span className="badge bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 shrink-0">
                                        {file.priority || file.importance || 'medium'}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Quick navigation */}
                {isCompleted && (
                    <div>
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">Explore this repository</h2>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <Link
                                to={`/repositories/${repositoryId}/explorer`}
                                className="card p-4 flex items-center gap-3 hover:border-accent-300 dark:hover:border-accent-700 transition-colors"
                            >
                                <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/30">
                                    <FolderTree size={18} className="text-blue-600 dark:text-blue-400" />
                                </div>
                                <div>
                                    <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">File Explorer</p>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400">Browse source files</p>
                                </div>
                            </Link>

                            <Link
                                to={`/repositories/${repositoryId}/architecture`}
                                className="card p-4 flex items-center gap-3 hover:border-accent-300 dark:hover:border-accent-700 transition-colors"
                            >
                                <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950/30">
                                    <Network size={18} className="text-purple-600 dark:text-purple-400" />
                                </div>
                                <div>
                                    <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Architecture</p>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400">Visualize dependencies</p>
                                </div>
                            </Link>

                            <Link
                                to={`/repositories/${repositoryId}/mentor`}
                                className="card p-4 flex items-center gap-3 hover:border-accent-300 dark:hover:border-accent-700 transition-colors"
                            >
                                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30">
                                    <Sparkles size={18} className="text-emerald-600 dark:text-emerald-400" />
                                </div>
                                <div>
                                    <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">AI Mentor</p>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400">Ask anything about the code</p>
                                </div>
                            </Link>
                        </div>
                    </div>
                )}

                {error && (
                    <p role="alert" className="text-sm text-red-500 mt-2">{error}</p>
                )}
            </div>
        </RepositoryLayout>
    );
}
