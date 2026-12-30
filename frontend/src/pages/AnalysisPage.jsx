
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
    Activity,
    LoaderCircle,
    CheckCircle2,
    XCircle,
    AlertCircle,
    Play,
    RefreshCw,
    FileCode2,
    Code2,
    Network,
} from 'lucide-react';
import toast from 'react-hot-toast';

import { repositoryApi } from '../api/repositoryApi';
import { analysisApi } from '../api/analysisApi';
import RepositoryLayout from '../components/RepositoryLayout';

const ACTIVE_STATUSES = new Set(['queued', 'processing']);

const POLL_INTERVAL_MS = 10_000;
const MAX_RETRY_INTERVAL_MS = 60_000;

const STAGE_LABELS = {
    queued: 'Waiting to start',
    fetching_metadata: 'Fetching repository metadata',
    analyzing_structure: 'Analyzing repository structure',
    parsing_source_files: 'Parsing source files',
    parsing_and_chunking_files: 'Parsing & chunking source files',
    indexing_chunks_and_symbols: 'Indexing code chunks & symbols',
    building_relationships: 'Building file relationships & entry points',
    completed: 'Analysis complete',
    failed: 'Analysis failed',
    interrupted: 'Analysis interrupted',
};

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

export default function AnalysisPage() {
    const { repositoryId } = useParams();

    const [repository, setRepository] = useState(null);
    const [job, setJob] = useState(null);
    const [loading, setLoading] = useState(true);
    const [starting, setStarting] = useState(false);
    const [cancelling, setCancelling] = useState(false);

    // Load repository and its latest job once per repository.
    useEffect(() => {
        let cancelled = false;

        async function loadStatus() {
            try {
                const response = await repositoryApi.get(repositoryId);
                const data = response.data.data;

                if (cancelled) return;

                setRepository(data.repository || null);
                setJob(data.latestJob || null);
            } catch (error) {
                if (!cancelled) {
                    toast.error(
                        error.response?.data?.error?.message ||
                        error.friendlyMessage ||
                        'Unable to load analysis status.'
                    );
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        }

        const timer = setTimeout(() => {
            setLoading(true);
            loadStatus();
        }, 0);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [repositoryId]);

    // Poll the current job. This also starts polling when a new job is created.
    useEffect(() => {
        if (!job?._id || !ACTIVE_STATUSES.has(job.status)) {
            return undefined;
        }

        let cancelled = false;
        let timeoutId = null;
        let retryDelay = POLL_INTERVAL_MS;

        const scheduleNextPoll = (delay) => {
            if (cancelled) return;

            timeoutId = setTimeout(pollJobStatus, delay);
        };

        const pollJobStatus = async () => {
            if (cancelled) return;

            try {
                const response = await analysisApi.getJobStatus(
                    repositoryId,
                    job._id
                );

                if (cancelled) return;

                const updatedJob = response.data.data.job;

                setJob(updatedJob);
                retryDelay = POLL_INTERVAL_MS;

                if (ACTIVE_STATUSES.has(updatedJob.status)) {
                    scheduleNextPoll(POLL_INTERVAL_MS);
                }
            } catch (error) {
                if (cancelled) return;

                retryDelay = Math.min(
                    Math.max(retryDelay * 2, POLL_INTERVAL_MS),
                    MAX_RETRY_INTERVAL_MS
                );

                const serverDelay = getRetryDelayMs(error, retryDelay);

                scheduleNextPoll(
                    Math.max(serverDelay, retryDelay)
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
    }, [repositoryId, job?._id, job?.status]);

    async function handleStartAnalysis(force = false) {
        try {
            setStarting(true);

            const response = await analysisApi.startAnalysis(
                repositoryId,
                force
            );

            const data = response.data.data;

            if (data.job) {
                setJob(data.job);
            }

            if (data.reused) {
                toast.success('Repository analysis is already completed.');
            } else if (data.alreadyRunning) {
                toast.success('Analysis is already running.');
            } else {
                toast.success('Analysis started.');
            }
        } catch (error) {
            toast.error(
                error.response?.data?.error?.message ||
                error.response?.data?.message ||
                error.friendlyMessage ||
                'Could not start analysis.'
            );
        } finally {
            setStarting(false);
        }
    }

    async function handleCancelAnalysis() {
        try {
            setCancelling(true);
            await analysisApi.cancelAnalysis(repositoryId);
            toast.success('Cancellation requested.');
            setJob((prev) => (prev ? { ...prev, status: 'cancelled', currentStage: 'cancelled' } : prev));
        } catch (error) {
            toast.error(
                error.response?.data?.error?.message ||
                error.friendlyMessage ||
                'Could not cancel analysis.'
            );
        } finally {
            setCancelling(false);
        }
    }

    const progress = Math.min(
        100,
        Math.max(0, Number(job?.progress || 0))
    );

    const isActive = job && ACTIVE_STATUSES.has(job.status);
    const stats = job?.stats || {};

    const stageLabel =
        STAGE_LABELS[job?.currentStage] ||
        job?.currentStage ||
        'Waiting for processing';

    return (
        <RepositoryLayout repositoryName={repository?.fullName}>
            <div className="max-w-3xl mx-auto space-y-6 p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <p className="text-xs font-semibold tracking-widest text-neutral-400 uppercase mb-1">
                            Repository processing
                        </p>
                        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
                            Analysis
                        </h1>
                        <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
                            Track Bodhi's repository indexing job in real time.
                        </p>
                    </div>

                    {isActive && !loading ? (
                        <button
                            type="button"
                            className="btn-secondary text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800"
                            onClick={handleCancelAnalysis}
                            disabled={cancelling}
                        >
                            {cancelling ? (
                                <>
                                    <LoaderCircle size={14} className="animate-spin" />
                                    Cancelling...
                                </>
                            ) : (
                                <>
                                    <XCircle size={14} />
                                    Cancel analysis
                                </>
                            )}
                        </button>
                    ) : !isActive && !loading && (
                        <button
                            className="btn-primary"
                            onClick={() =>
                                handleStartAnalysis(job?.status === 'completed')
                            }
                            disabled={starting}
                        >
                            {starting ? (
                                <>
                                    <LoaderCircle size={14} className="animate-spin" />
                                    Starting...
                                </>
                            ) : job?.status === 'completed' ? (
                                <>
                                    <RefreshCw size={14} />
                                    Reanalyze
                                </>
                            ) : (
                                <>
                                    <Play size={14} />
                                    Start analysis
                                </>
                            )}
                        </button>
                    )}
                </div>

                <div className="card p-5">
                    <div className="flex items-center gap-3 mb-2">
                        <Activity size={18} className="text-neutral-500" />
                        <strong className="text-sm text-neutral-900 dark:text-neutral-100">
                            Analysis status
                        </strong>
                    </div>

                    {loading ? (
                        <div className="flex items-center gap-3 py-8 justify-center text-neutral-500">
                            <LoaderCircle className="animate-spin" size={22} />
                            <p>Loading analysis...</p>
                        </div>
                    ) : !job ? (
                        <div className="text-center py-8">
                            <p className="text-neutral-500 dark:text-neutral-400 mb-4">
                                No analysis job found. Start analysis from the overview page or use the button above.
                            </p>
                            <button
                                className="btn-primary"
                                onClick={() => handleStartAnalysis(false)}
                                disabled={starting}
                            >
                                {starting ? (
                                    <>
                                        <LoaderCircle size={14} className="animate-spin" />
                                        Starting...
                                    </>
                                ) : (
                                    <>
                                        <Play size={14} />
                                        Start analysis
                                    </>
                                )}
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            <div className="flex items-center gap-3">
                                {job.status === 'completed' ? (
                                    <CheckCircle2 className="text-emerald-500" size={22} />
                                ) : job.status === 'failed' ? (
                                    <XCircle className="text-red-500" size={22} />
                                ) : (
                                    <LoaderCircle className="animate-spin text-blue-500" size={22} />
                                )}

                                <div>
                                    <p className="font-semibold text-neutral-900 dark:text-neutral-100 capitalize">
                                        {job.status === 'processing'
                                            ? 'In progress'
                                            : job.status}
                                    </p>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400">
                                        {stageLabel}
                                    </p>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <div className="flex justify-between text-xs text-neutral-500 dark:text-neutral-400">
                                    <span>Overall progress</span>
                                    <span className="font-medium">{progress}%</span>
                                </div>
                                <div className="h-2 bg-neutral-200 dark:bg-neutral-700 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-accent-500 rounded-full transition-all duration-500"
                                        style={{ width: `${progress}%` }}
                                    />
                                </div>
                            </div>

                            {job.error && (
                                <div className="flex items-start gap-2 p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg">
                                    <AlertCircle size={16} className="text-red-500 mt-0.5 shrink-0" />
                                    <p className="text-sm text-red-700 dark:text-red-400">
                                        {job.error.message || 'Analysis job failed.'}
                                    </p>
                                </div>
                            )}

                            {job.startedAt && (
                                <div className="grid grid-cols-2 gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                                    <div>
                                        <span className="block font-medium text-neutral-700 dark:text-neutral-300">
                                            Started
                                        </span>
                                        {new Date(job.startedAt).toLocaleString()}
                                    </div>

                                    {job.completedAt && (
                                        <div>
                                            <span className="block font-medium text-neutral-700 dark:text-neutral-300">
                                                Completed
                                            </span>
                                            {new Date(job.completedAt).toLocaleString()}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Stats after job runs */}
                {job?.stats && Object.keys(stats).length > 0 && (
                    <div>
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                            Analysis results
                        </h2>

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            {[
                                {
                                    label: 'Files discovered',
                                    value: stats.filesDiscovered ?? 0,
                                    icon: FileCode2,
                                },
                                {
                                    label: 'Files parsed',
                                    value: stats.filesParsed ?? 0,
                                    icon: Code2,
                                },
                                {
                                    label: 'Parse failures',
                                    value: stats.filesFailed ?? 0,
                                    icon: AlertCircle,
                                },
                                {
                                    label: 'Symbols extracted',
                                    value: stats.symbolsExtracted ?? 0,
                                    icon: Code2,
                                },
                                {
                                    label: 'Code chunks',
                                    value: stats.chunksCreated ?? 0,
                                    icon: FileCode2,
                                },
                                {
                                    label: 'Relationships',
                                    value: stats.relationshipsExtracted ?? 0,
                                    icon: Network,
                                },
                            ].map(({ label, value, icon: Icon }) => (
                                <article
                                    key={label}
                                    className="card p-4 flex items-center gap-3"
                                >
                                    <div className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 shrink-0">
                                        <Icon
                                            size={16}
                                            className="text-neutral-600 dark:text-neutral-400"
                                        />
                                    </div>
                                    <div>
                                        <p className="text-xs text-neutral-500 dark:text-neutral-400">
                                            {label}
                                        </p>
                                        <p className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
                                            {Number(value).toLocaleString()}
                                        </p>
                                    </div>
                                </article>
                            ))}
                        </div>
                    </div>
                )}

                {job?.status === 'completed' && (stats.filesExcludedByLimit > 0 || stats.chunksOmitted > 0 || repository?.treeTruncated) && (
                    <div className="flex items-start gap-2 p-3 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-lg text-xs text-amber-800 dark:text-amber-300">
                        <AlertCircle size={15} className="shrink-0 mt-0.5" />
                        <span>
                            Partial indexing bounds applied: {stats.filesExcludedByLimit || 0} file(s) excluded by repository caps and {stats.chunksOmitted || 0} chunk(s) omitted per-file limits. Check File Explorer or Repository overview for full breakdown.
                        </span>
                    </div>
                )}

                {job?.status === 'completed' && (
                    <div className="flex gap-3">
                        <Link
                            to={`/repositories/${repositoryId}`}
                            className="btn-primary"
                        >
                            View overview
                        </Link>
                        <Link
                            to={`/repositories/${repositoryId}/explorer`}
                            className="btn-secondary"
                        >
                            Explore files
                        </Link>
                    </div>
                )}
            </div>
        </RepositoryLayout>
    );
}
