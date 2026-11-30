import { NavLink, Link, useParams } from 'react-router-dom';
import { useState } from 'react';
import {
    LayoutDashboard,
    Activity,
    FolderTree,
    Network,
    Code2,
    Sparkles,
    ArrowLeft,
    Menu,
    RefreshCw,
} from 'lucide-react';
import ThemeToggle from './ThemeToggle';

const navigation = [
    { label: 'Overview', path: '', icon: LayoutDashboard },
    { label: 'Analysis', path: '/analysis', icon: Activity },
    { label: 'Explorer', path: '/explorer', icon: FolderTree },
    { label: 'Architecture', path: '/architecture', icon: Network },
    { label: 'Symbols', path: '/symbols', icon: Code2 },
    { label: 'AI Mentor', path: '/mentor', icon: Sparkles },
];

function SidebarNavContent({ displayName, base, onNavigate, onRefresh }) {
    return (
        <div className="flex flex-col h-full">
            {/* Logo */}
            <Link
                to="/"
                className="flex items-center gap-2.5 px-4 py-4 font-bold text-neutral-900 dark:text-neutral-100 hover:text-accent-600 dark:hover:text-accent-400 transition-colors border-b border-neutral-200 dark:border-neutral-800 shrink-0"
                onClick={onNavigate}
            >
                <div className="p-1.5 rounded-lg bg-accent-600 shrink-0">
                    <Code2 size={15} className="text-white" />
                </div>
                <span>Bodhi<span className="text-accent-500">.</span></span>
            </Link>

            {/* Repository info */}
            <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
                <p className="text-[10px] font-semibold tracking-widest text-neutral-400 dark:text-neutral-500 uppercase mb-1">
                    Current repository
                </p>
                <p
                    className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate"
                    title={displayName}
                >
                    {displayName}
                </p>
            </div>

            {/* Navigation */}
            <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
                {navigation.map(({ label, path, icon: Icon }) => {
                    const destination = base + path;

                    return (
                        <NavLink
                            key={label}
                            to={destination}
                            end={path === ''}
                            onClick={onNavigate}
                            className={({ isActive }) =>
                                `sidebar-link ${isActive ? 'active' : ''}`
                            }
                        >
                            <Icon size={16} />
                            <span>{label}</span>
                        </NavLink>
                    );
                })}
            </nav>

            {/* Bottom actions */}
            <div className="px-2 py-3 border-t border-neutral-200 dark:border-neutral-800 space-y-1 shrink-0">
                <button
                    onClick={onRefresh}
                    className="sidebar-link w-full text-left"
                    title="Reload page"
                >
                    <RefreshCw size={16} />
                    <span>Refresh</span>
                </button>
                <Link
                    to="/"
                    className="sidebar-link"
                    onClick={onNavigate}
                >
                    <ArrowLeft size={16} />
                    <span>Back to home</span>
                </Link>
                <div className="flex items-center px-3 py-2">
                    <ThemeToggle />
                </div>
            </div>
        </div>
    );
}

export default function RepositoryLayout({ children, repositoryName }) {
    const { repositoryId } = useParams();
    const [mobileOpen, setMobileOpen] = useState(false);
    const base = `/repositories/${repositoryId}`;
    const displayName = repositoryName || 'Repository';

    const handleRefresh = () => {
        window.location.reload();
    };

    const handleCloseMobile = () => {
        setMobileOpen(false);
    };

    return (
        <div className="flex h-screen overflow-hidden bg-white dark:bg-neutral-950">
            {/* Desktop sidebar */}
            <aside className="hidden md:flex flex-col w-56 shrink-0 border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950">
                <SidebarNavContent
                    displayName={displayName}
                    base={base}
                    onNavigate={handleCloseMobile}
                    onRefresh={handleRefresh}
                />
            </aside>

            {/* Mobile sidebar overlay */}
            {mobileOpen && (
                <div className="fixed inset-0 z-50 md:hidden">
                    <div
                        className="absolute inset-0 bg-black/40"
                        onClick={handleCloseMobile}
                    />
                    <aside className="relative w-64 h-full bg-white dark:bg-neutral-950 border-r border-neutral-200 dark:border-neutral-800 shadow-xl">
                        <SidebarNavContent
                            displayName={displayName}
                            base={base}
                            onNavigate={handleCloseMobile}
                            onRefresh={handleRefresh}
                        />
                    </aside>
                </div>
            )}

            {/* Main content */}
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
                {/* Mobile topbar */}
                <div className="md:hidden flex items-center justify-between px-4 h-14 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 shrink-0">
                    <button
                        onClick={() => setMobileOpen(true)}
                        className="p-2 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        aria-label="Open navigation"
                    >
                        <Menu size={20} />
                    </button>
                    <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate max-w-[180px]">
                        {displayName}
                    </span>
                    <ThemeToggle />
                </div>

                {/* Page content */}
                <main className="flex-1 overflow-y-auto">
                    {children}
                </main>
            </div>
        </div>
    );
}
