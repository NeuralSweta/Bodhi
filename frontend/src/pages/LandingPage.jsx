
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    GitBranch,
    ArrowRight,
    FolderTree,
    Network,
    BookOpen,
    Search,
    Code2,
    Sparkles,
    ShieldCheck,
    Brain,
    Zap,
} from 'lucide-react';
import toast from 'react-hot-toast';
import ThemeToggle from '../components/ThemeToggle';
import { repositoryApi } from '../api/repositoryApi.js';
import { analysisApi } from '../api/analysisApi.js';

const features = [
    {
        icon: FolderTree,
        title: 'Repository Explorer',
        description:
            'Navigate files and directories with syntax highlighting and metadata. Understand what each file does before reading it.',
    },
    {
        icon: Network,
        title: 'Architecture Visualization',
        description:
            'Interactive dependency graph showing how files, modules and components connect. See entry points and important modules at a glance.',
    },
    {
        icon: Code2,
        title: 'Symbol Browser',
        description:
            'Browse functions, classes, methods, and exports extracted by tree-sitter. Search by name, file, or type across the whole codebase.',
    },
    {
        icon: Brain,
        title: 'AI Mentor',
        description:
            'Ask questions about the codebase. Bodhi retrieves the relevant files and symbols and answers with grounded, repository-specific context.',
    },
    {
        icon: BookOpen,
        title: 'Contributor Guidance',
        description:
            'Build a clear mental model of an unfamiliar repository before making your first contribution.',
    },
    {
        icon: Zap,
        title: 'Deep Code Analysis',
        description:
            'Tree-sitter parsing extracts real symbols and relationships from JavaScript and TypeScript source files.',
    },
];

const steps = [
    {
        number: '01',
        icon: GitBranch,
        title: 'Connect a repository',
        description: 'Paste any public GitHub repository URL to begin.',
    },
    {
        number: '02',
        icon: Search,
        title: 'Bodhi analyzes the codebase',
        description: 'Bodhi indexes files, identifies technologies, parses source code, and maps file relationships.',
    },
    {
        number: '03',
        icon: Sparkles,
        title: 'Understand and contribute',
        description: 'Explore the architecture, browse symbols, and ask the AI Mentor anything about the code.',
    },
];

const EXAMPLE_REPOS = [
    'https://github.com/expressjs/express',
    'https://github.com/facebook/react',
    'https://github.com/vitejs/vite',
];

export default function LandingPage() {
    const [repoUrl, setRepoUrl] = useState('');
    const [loading, setLoading] = useState(false);
    const navigate = useNavigate();

    const handleAnalyze = async (event) => {
        event.preventDefault();

        const trimmedUrl = repoUrl.trim();

        if (!trimmedUrl) {
            toast.error('Please enter a GitHub repository URL.');
            return;
        }

        try {
            const parsedUrl = new URL(trimmedUrl);

            if (
                parsedUrl.protocol !== 'https:' ||
                parsedUrl.hostname.toLowerCase() !== 'github.com' ||
                !/^\/[^/]+\/[^/]+\/?$/.test(parsedUrl.pathname.replace(/\.git$/i, '').replace(/\/$/, '') + '/')
            ) {
                toast.error('Enter a valid GitHub repository URL (https://github.com/owner/repo).');
                return;
            }
        } catch {
            toast.error('Please enter a valid URL.');
            return;
        }

        setLoading(true);

        try {
            const response = await repositoryApi.create(trimmedUrl);
            const data = response.data.data;
            const repositoryId = data.repositoryId;

            if (!repositoryId) {
                throw new Error('Repository ID was not returned by the backend.');
            }

            // If the repository was just created or has never been analyzed, kick off analysis
            if (data.created || data.repository?.indexingStatus === 'pending') {
                try {
                    await analysisApi.startAnalysis(repositoryId, false);
                } catch {
                    // Non-fatal: the user can start analysis manually from the dashboard
                }
                toast.success('Repository connected — analysis started!');
                navigate(`/repositories/${repositoryId}/analysis`);
            } else {
                toast.success('Repository connected.');
                navigate(`/repositories/${repositoryId}`);
            }
        } catch (error) {
            toast.error(
                error.response?.data?.error?.message ||
                error.response?.data?.message ||
                error.friendlyMessage ||
                error.message ||
                'Could not connect to the repository.'
            );
        } finally {
            setLoading(false);
        }
    };

    const handleSelectExample = (url) => {
        setRepoUrl(url);
    };

    return (
        <div className="min-h-screen bg-white dark:bg-neutral-950">
            {/* Navigation */}
            <header className="sticky top-0 z-40 border-b border-neutral-200 dark:border-neutral-800 bg-white/90 dark:bg-neutral-950/90 backdrop-blur-sm">
                <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between gap-4">
                    <a href="/" className="flex items-center gap-2 font-bold text-neutral-900 dark:text-neutral-100">
                        <div className="p-1.5 rounded-lg bg-accent-600">
                            <Code2 size={16} className="text-white" />
                        </div>
                        <span>Bodhi<span className="text-accent-500">.</span></span>
                    </a>

                    <nav className="flex items-center gap-6">
                        <a href="#features" className="text-sm text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors hidden sm:block">
                            Features
                        </a>
                        <a href="#how-it-works" className="text-sm text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors hidden sm:block">
                            How it works
                        </a>
                        <a
                            href="https://github.com/expressjs/express"
                            target="_blank"
                            rel="noreferrer"
                            className="text-sm text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors"
                        >
                            <GitBranch size={18} />
                        </a>
                        <ThemeToggle />
                    </nav>
                </div>
            </header>

            <main>
                {/* Hero */}
                <section className="max-w-4xl mx-auto px-6 pt-20 pb-16 text-center">
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-accent-50 dark:bg-accent-950/30 border border-accent-200 dark:border-accent-800 text-accent-700 dark:text-accent-400 text-xs font-medium mb-6">
                        <Sparkles size={13} />
                        AI-powered repository understanding
                    </div>

                    <h1 className="text-4xl sm:text-5xl font-extrabold text-neutral-900 dark:text-neutral-100 leading-tight mb-4">
                        Understand any codebase.{' '}
                        <span className="text-accent-600 dark:text-accent-400">
                            Start contributing with confidence.
                        </span>
                    </h1>

                    <p className="text-lg text-neutral-600 dark:text-neutral-400 max-w-2xl mx-auto mb-10">
                        Bodhi analyzes GitHub repositories and helps you understand their architecture,
                        explore source files, map dependencies, and ask an AI mentor that knows the actual code.
                    </p>

                    {/* Repository Input */}
                    <form onSubmit={handleAnalyze} className="max-w-2xl mx-auto">
                        <div className="flex gap-2 p-1.5 bg-white dark:bg-neutral-900 border-2 border-neutral-200 dark:border-neutral-700 rounded-xl focus-within:border-accent-500 transition-colors">
                            <div className="flex items-center pl-3 text-neutral-400">
                                <GitBranch size={18} />
                            </div>
                            <input
                                type="url"
                                value={repoUrl}
                                onChange={(event) => setRepoUrl(event.target.value)}
                                placeholder="https://github.com/owner/repository"
                                aria-label="GitHub repository URL"
                                required
                                disabled={loading}
                                className="flex-1 bg-transparent text-sm text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 dark:placeholder-neutral-500 outline-none py-2 px-2"
                            />
                            <button
                                type="submit"
                                disabled={loading}
                                className="btn-primary py-2 px-5 shrink-0"
                            >
                                {loading ? (
                                    <>
                                        <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                        </svg>
                                        Connecting...
                                    </>
                                ) : (
                                    <>
                                        Analyze
                                        <ArrowRight size={16} />
                                    </>
                                )}
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-2 mt-3">
                            <span className="text-xs text-neutral-400">Try:</span>
                            {EXAMPLE_REPOS.map((url) => {
                                const name = url.split('/').slice(-2).join('/');
                                return (
                                    <button
                                        key={url}
                                        type="button"
                                        onClick={() => handleSelectExample(url)}
                                        className="text-xs text-accent-600 dark:text-accent-400 hover:underline"
                                    >
                                        {name}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="flex items-center justify-center gap-1.5 mt-3 text-xs text-neutral-400">
                            <ShieldCheck size={13} />
                            Public repositories only · No code is stored permanently
                        </div>
                    </form>
                </section>

                {/* Product preview mock */}
                <section className="max-w-5xl mx-auto px-6 pb-20">
                    <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden shadow-xl">
                        <div className="flex items-center gap-2 px-4 py-3 bg-neutral-100 dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800">
                            <div className="flex gap-1.5">
                                <div className="w-3 h-3 rounded-full bg-red-400" />
                                <div className="w-3 h-3 rounded-full bg-amber-400" />
                                <div className="w-3 h-3 rounded-full bg-emerald-400" />
                            </div>
                            <span className="text-xs text-neutral-500 dark:text-neutral-400 ml-2">bodhi.ai · repository overview</span>
                        </div>
                        <div className="flex h-64 bg-white dark:bg-neutral-950">
                            <div className="w-48 shrink-0 border-r border-neutral-200 dark:border-neutral-800 p-3">
                                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 mb-2 uppercase tracking-wide">Navigation</p>
                                {['Overview', 'Analysis', 'Explorer', 'Architecture', 'Symbols', 'AI Mentor'].map((item, i) => (
                                    <div key={item} className={`flex items-center gap-2 px-2 py-1.5 rounded text-xs mb-0.5 ${i === 0 ? 'bg-accent-50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-400' : 'text-neutral-600 dark:text-neutral-400'}`}>
                                        <div className="w-1.5 h-1.5 rounded-full bg-current opacity-50" />
                                        {item}
                                    </div>
                                ))}
                            </div>
                            <div className="flex-1 p-4">
                                <div className="flex items-center justify-between mb-4">
                                    <div>
                                        <p className="text-xs text-neutral-400 uppercase tracking-wide">Repository workspace</p>
                                        <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">expressjs/express</p>
                                    </div>
                                    <span className="badge bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 text-xs">Analysis complete</span>
                                </div>
                                <div className="grid grid-cols-4 gap-3">
                                    {[
                                        { label: 'Files', value: '215' },
                                        { label: 'Symbols', value: '1,280' },
                                        { label: 'Relations', value: '340' },
                                        { label: 'Languages', value: 'JS, TS' },
                                    ].map((s) => (
                                        <div key={s.label} className="card p-3">
                                            <p className="text-xs text-neutral-400">{s.label}</p>
                                            <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{s.value}</p>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Features */}
                <section id="features" className="border-t border-neutral-200 dark:border-neutral-800 py-20">
                    <div className="max-w-6xl mx-auto px-6">
                        <div className="text-center mb-12">
                            <span className="text-xs font-semibold tracking-widest text-accent-600 dark:text-accent-400 uppercase">What Bodhi does</span>
                            <h2 className="mt-2 text-3xl font-bold text-neutral-900 dark:text-neutral-100">More than just reading code</h2>
                            <p className="mt-3 text-neutral-600 dark:text-neutral-400 max-w-xl mx-auto">
                                Understand the bigger picture of a repository before diving into implementation.
                            </p>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                            {features.map((feature) => {
                                const Icon = feature.icon;
                                return (
                                    <article key={feature.title} className="card p-5">
                                        <div className="p-2.5 rounded-lg bg-accent-50 dark:bg-accent-950/30 inline-flex mb-3">
                                            <Icon size={20} className="text-accent-600 dark:text-accent-400" />
                                        </div>
                                        <h3 className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1.5">{feature.title}</h3>
                                        <p className="text-sm text-neutral-600 dark:text-neutral-400">{feature.description}</p>
                                    </article>
                                );
                            })}
                        </div>
                    </div>
                </section>

                {/* How it works */}
                <section id="how-it-works" className="border-t border-neutral-200 dark:border-neutral-800 py-20 bg-neutral-50 dark:bg-neutral-900/50">
                    <div className="max-w-6xl mx-auto px-6">
                        <div className="text-center mb-12">
                            <span className="text-xs font-semibold tracking-widest text-accent-600 dark:text-accent-400 uppercase">Your workflow</span>
                            <h2 className="mt-2 text-3xl font-bold text-neutral-900 dark:text-neutral-100">From unfamiliar to understandable</h2>
                            <p className="mt-3 text-neutral-600 dark:text-neutral-400">Three steps to get started with a new codebase.</p>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                            {steps.map((step) => {
                                const Icon = step.icon;
                                return (
                                    <div key={step.number} className="text-center">
                                        <div className="relative inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-sm mb-4">
                                            <Icon size={24} className="text-accent-600 dark:text-accent-400" />
                                            <span className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-accent-600 text-white text-xs flex items-center justify-center font-bold">
                                                {step.number.replace('0', '')}
                                            </span>
                                        </div>
                                        <h3 className="font-semibold text-neutral-900 dark:text-neutral-100 mb-2">{step.title}</h3>
                                        <p className="text-sm text-neutral-600 dark:text-neutral-400">{step.description}</p>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </section>

                {/* CTA */}
                <section className="border-t border-neutral-200 dark:border-neutral-800 py-20">
                    <div className="max-w-2xl mx-auto px-6 text-center">
                        <h2 className="text-3xl font-bold text-neutral-900 dark:text-neutral-100 mb-4">
                            Ready to understand a repository?
                        </h2>
                        <p className="text-neutral-600 dark:text-neutral-400 mb-8">
                            Paste any public GitHub URL and Bodhi will analyze it for you.
                        </p>
                        <button
                            onClick={() => document.querySelector('input[type="url"]')?.focus()}
                            className="btn-primary text-base px-8 py-3"
                        >
                            Get started
                            <ArrowRight size={18} />
                        </button>
                    </div>
                </section>
            </main>

            {/* Footer */}
            <footer className="border-t border-neutral-200 dark:border-neutral-800 py-8">
                <div className="max-w-6xl mx-auto px-6 flex flex-wrap items-center justify-between gap-4">
                    <a href="/" className="flex items-center gap-2 font-bold text-neutral-900 dark:text-neutral-100">
                        <Code2 size={16} className="text-accent-600" />
                        Bodhi<span className="text-accent-500">.</span>
                    </a>
                    <span className="text-sm text-neutral-500 dark:text-neutral-400">
                        AI-powered repository intelligence. Built for curious developers.
                    </span>
                </div>
            </footer>
        </div>
    );
}
