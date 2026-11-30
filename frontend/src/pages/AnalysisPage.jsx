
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

const STAGE_LABELS = {
    queued: 'Waiting to start',
    fetching_metadata: 'Fetching repository metadata',
    analyzing_structure: 'Analyzing repository structure',
    parsing_source_files: 'Parsing source files',
    building_relationships: 'Building file relationships',
    completed: 'Analysis complete',
    failed: 'Analysis failed',
};

export default function AnalysisPage() {
    const { repositoryId } = useParams();

    const [repository, setRepository] = useState(null);
    const [job, setJob] = useState(null);
    const [loading, setLoading] = useState(true);
    const [starting, setStarting] = useState(false);

    useEffect(() => {
        let cancelled = false;
        let timeoutId;

        async function loadStatus() {
            try {
                const response = await repositoryApi.get(repositoryId);
                const data = response.data.data;

                if (cancelled) return;

                setRepository(data.repository);

                const latestJob = data.latestJob;

                if (!latestJob) {
                    setJob(null);
                    return;
                }

                setJob(latestJob);

                // Backend uses 'queued' | 'processing' (not 'running')
                if (ACTIVE_STATUSES.has(latestJob.status)) {
                    timeoutId = setTimeout(pollStatus, 2000);
                }

                async function pollStatus() {
                    if (cancelled) return;
                    try {
                        const statusResponse = await analysisApi.getJobStatus(
                            repositoryId,
                            latestJob._id
                        );

                        if (cancelled) return;

                        const updated = statusResponse.data.data.job;
                        setJob(updated);

                        if (ACTIVE_STATUSES.has(updated.status)) {
                            timeoutId = setTimeout(pollStatus, 2000);
                        }
                    } catch {
                        if (!cancelled) {
                            timeoutId = setTimeout(pollStatus, 4000);
                        }
                    }
                }
            } catch {
                if (!cancelled) toast.error('Unable to load analysis status.');
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        loadStatus();

        return () => {
            cancelled = true;
            clearTimeout(timeoutId);
        };
    }, [repositoryId]);

    async function handleStartAnalysis(force = false) {
        try {
            setStarting(true);
            const response = await analysisApi.startAnalysis(repositoryId, force);
            const data = response.data.data;
            if (data.job) setJob(data.job);
            toast.success(data.alreadyRunning ? 'Analysis already running.' : 'Analysis started.');
        } catch (err) {
            toast.error(
                err.response?.data?.error?.message ||
                err.friendlyMessage ||
                'Could not start analysis.'
            );
        } finally {
            setStarting(false);
        }
    }

    const progress = Math.min(100, Math.max(0, Number(job?.progress || 0)));
    const isActive = job && ACTIVE_STATUSES.has(job.status);
    const stats = job?.stats || {};

    const stageLabel = STAGE_LABELS[job?.currentStage] || job?.currentStage || 'Waiting for processing';

    return (
        <RepositoryLayout repositoryName={repository?.fullName}>
            <div className="max-w-3xl mx-auto space-y-6 p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <p className="text-xs font-semibold tracking-widest text-neutral-400 uppercase mb-1">Repository processing</p>
                        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">Analysis</h1>
                        <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
                            Track Bodhi's repository indexing job in real time.
                        </p>
                    </div>

                    {!isActive && (
                        <button
                            className="btn-primary"
                            onClick={() => handleStartAnalysis(job?.status === 'completed')}
                            disabled={starting}
                        >
                            {starting ? (
                                <><LoaderCircle size={14} className="animate-spin" /> Starting...</>
                            ) : job?.status === 'completed' ? (
                                <><RefreshCw size={14} /> Reanalyze</>
                            ) : (
                                <><Play size={14} /> Start analysis</>
                            )}
                        </button>
                    )}
                </div>

                <div className="card p-5">
                    <div className="flex items-center gap-3 mb-2">
                        <Activity size={18} className="text-neutral-500" />
                        <strong className="text-sm text-neutral-900 dark:text-neutral-100">Analysis status</strong>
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
                            <button className="btn-primary" onClick={() => handleStartAnalysis(false)} disabled={starting}>
                                <Play size={14} /> Start analysis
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
                                        {job.status === 'processing' ? 'In progress' : job.status}
                                    </p>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400">{stageLabel}</p>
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
                                        <span className="block font-medium text-neutral-700 dark:text-neutral-300">Started</span>
                                        {new Date(job.startedAt).toLocaleString()}
                                    </div>
                                    {job.completedAt && (
                                        <div>
                                            <span className="block font-medium text-neutral-700 dark:text-neutral-300">Completed</span>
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
                        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-3">Analysis results</h2>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            {[
                                { label: 'Files discovered', value: stats.filesDiscovered ?? 0, icon: FileCode2 },
                                { label: 'Files parsed', value: stats.filesParsed ?? 0, icon: Code2 },
                                { label: 'Parse failures', value: stats.filesFailed ?? 0, icon: AlertCircle },
                                { label: 'Symbols extracted', value: stats.symbolsExtracted ?? 0, icon: Code2 },
                                { label: 'Relationships', value: stats.relationshipsExtracted ?? 0, icon: Network },
                            ].map(({ label, value, icon: Icon }) => (
                                <article key={label} className="card p-4 flex items-center gap-3">
                                    <div className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 shrink-0">
                                        <Icon size={16} className="text-neutral-600 dark:text-neutral-400" />
                                    </div>
                                    <div>
                                        <p className="text-xs text-neutral-500 dark:text-neutral-400">{label}</p>
                                        <p className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
                                            {Number(value).toLocaleString()}
                                        </p>
                                    </div>
                                </article>
                            ))}
                        </div>
                    </div>
                )}

                {job?.status === 'completed' && (
                    <div className="flex gap-3">
                        <Link to={`/repositories/${repositoryId}`} className="btn-primary">
                            View overview
                        </Link>
                        <Link to={`/repositories/${repositoryId}/explorer`} className="btn-secondary">
                            Explore files
                        </Link>
                    </div>
                )}
            </div>
        </RepositoryLayout>
    );
}
