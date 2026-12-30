import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import {
    Sparkles,
    Send,
    Bot,
    User,
    LoaderCircle,
    FileCode2,
    AlertCircle,
    Plus,
    MessageSquare,
    Trash2,
    ChevronRight,
    BookOpen,
    FolderTree,
    Square,
    ShieldCheck,
    ShieldAlert,
    Languages,
    GraduationCap,
    Volume2,
    X,
    ExternalLink,
} from 'lucide-react';
import toast from 'react-hot-toast';

import RepositoryLayout from '../components/RepositoryLayout';
import RichMarkdown from '../components/RichMarkdown';
import { MessageSpeechControls, VoiceInputController } from '../components/VoiceControls';
import { mentorApi } from '../api/mentorApi';
import { getAvailableVoices, getSpeechSynthesisSupport } from '../utils/voiceService';

const TEACHING_MODES = [
    { id: 'beginner', label: 'Beginner' },
    { id: 'intermediate', label: 'Intermediate' },
    { id: 'advanced', label: 'Advanced' },
    { id: 'interview', label: 'Interview Prep' },
    { id: 'walkthrough', label: 'Walkthrough' },
    { id: 'debugging', label: 'Debugging' },
    { id: 'architecture', label: 'Architecture' },
];

const LANGUAGES = [
    { id: 'auto', label: 'Auto (EN / Hinglish)' },
    { id: 'english', label: 'English' },
    { id: 'hinglish', label: 'Hinglish' },
];

const welcomeMessage = {
    role: 'assistant',
    content:
        "I'm **Bodhi**, your repository-grounded AI Mentor. I explain code using indexed chunks, AST symbols, entry points, and dependency graphs — in **English** or **Hinglish**, via **text or voice**.\n\nTry asking:\n- How is this repository structured?\n- Where does execution start?\n- Ye project kaise kaam karta hai? Hinglish mein samjhao.\n- Trace an API request from route to database.",
    sources: [],
};

const SUGGESTED_QUESTIONS = [
    'How is this repository structured?',
    'Where does execution start?',
    'Trace an API request end-to-end',
    'Is repository ka flow Hinglish mein samjhao',
    'What technologies and layers are used?',
];

function getErrorMessage(error) {
    return (
        error?.response?.data?.error?.message ||
        error?.friendlyMessage ||
        error?.message ||
        'Something went wrong. Please try again.'
    );
}

function VerificationBadge({ verification }) {
    if (!verification) return null;
    const overall = verification.overall_status || verification.status;
    const detailText = [
        `Citations: ${verification.citation_validity || 'n/a'}`,
        `Symbols: ${verification.symbol_validity || 'n/a'}`,
        `Lines: ${verification.line_range_validity || 'n/a'}`,
        `Claims: ${verification.claim_support || 'n/a'}`,
        ...(verification.warnings || []),
    ].join(' · ');

    if (overall === 'verified') {
        return (
            <span
                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400"
                title={detailText}
            >
                <ShieldCheck size={11} />
                Verified ({verification.verifiedSourceCount} sources)
            </span>
        );
    }
    if (overall === 'partially_verified' || overall === 'partial') {
        return (
            <span
                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400"
                title={detailText}
            >
                <ShieldAlert size={11} />
                Partially verified
            </span>
        );
    }
    if (overall === 'invalid_references' || overall === 'unverified_claims') {
        return (
            <span
                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400"
                title={detailText}
            >
                <ShieldAlert size={11} />
                {overall === 'invalid_references' ? 'Invalid references' : 'Unverified claims'}
            </span>
        );
    }
    return (
        <span
            className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400"
            title={detailText}
        >
            <AlertCircle size={11} />
            Limited indexed evidence
        </span>
    );
}

function ConversationItem({ conv, isActive, onSelect, onDelete, onRename }) {
    const [editing, setEditing] = useState(false);
    const [title, setTitle] = useState(conv.title || '');

    const handleRename = async () => {
        if (title.trim() && title !== conv.title) {
            await onRename(conv.conversationId, title.trim());
        }
        setEditing(false);
    };

    return (
        <div
            className={`group flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                isActive
                    ? 'bg-accent-50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-400'
                    : 'hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
            }`}
            onClick={() => !editing && onSelect(conv.conversationId)}
        >
            <MessageSquare size={14} className="shrink-0" />
            {editing ? (
                <input
                    className="flex-1 text-xs bg-transparent border-b border-neutral-300 dark:border-neutral-600 outline-none py-0.5"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    onBlur={handleRename}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRename();
                        if (e.key === 'Escape') setEditing(false);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    autoFocus
                />
            ) : (
                <span
                    className="flex-1 text-xs truncate"
                    onDoubleClick={(e) => {
                        e.stopPropagation();
                        setEditing(true);
                        setTitle(conv.title || '');
                    }}
                    title="Double-click to rename"
                >
                    {conv.title || 'Untitled conversation'}
                </span>
            )}
            <button
                type="button"
                className="opacity-0 group-hover:opacity-100 transition-opacity text-neutral-400 hover:text-red-500"
                onClick={(e) => {
                    e.stopPropagation();
                    onDelete(conv.conversationId);
                }}
                title="Delete conversation"
            >
                <Trash2 size={13} />
            </button>
        </div>
    );
}

export default function AIMentorPage() {
    const { repositoryId } = useParams();
    const [searchParams, setSearchParams] = useSearchParams();

    const focusFile = searchParams.get('file');
    const focusStart = searchParams.get('startLine');
    const focusEnd = searchParams.get('endLine');
    const focusSymbol = searchParams.get('symbol');

    const [question, setQuestion] = useState(() => {
        if (focusFile && focusStart) {
            return `Explain \`${focusFile}:${focusStart}-${focusEnd || focusStart}\` line by line.`;
        }
        if (focusFile) {
            return `Explain what \`${focusFile}\` does and how it connects to the rest of the project.`;
        }
        return '';
    });

    const [conversationId, setConversationId] = useState(() => {
        try {
            return localStorage.getItem(`bodhi-mentor-${repositoryId}`) || '';
        } catch {
            return '';
        }
    });

    const [mode, setMode] = useState(focusStart ? 'walkthrough' : 'beginner');
    const [language, setLanguage] = useState('auto');
    const [messages, setMessages] = useState([welcomeMessage]);
    const [sending, setSending] = useState(false);
    const [streamingMeta, setStreamingMeta] = useState(null);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [errorMessage, setErrorMessage] = useState('');
    const [conversations, setConversations] = useState([]);
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [capabilities, setCapabilities] = useState(null);

    // Voice preferences
    const [autoSpeak, setAutoSpeak] = useState(false);
    const [speechRate, setSpeechRate] = useState(1.0);
    const [voices, setVoices] = useState(() => getAvailableVoices());
    const [selectedVoiceUri, setSelectedVoiceUri] = useState('');
    const [isMicActive, setIsMicActive] = useState(false);

    const messagesEndRef = useRef(null);
    const textareaRef = useRef(null);
    const streamAbortRef = useRef(null);

    const ttsSupported = getSpeechSynthesisSupport();

    const scrollToBottom = useCallback(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, []);

    useEffect(() => {
        scrollToBottom();
    }, [messages, sending, scrollToBottom]);

    useEffect(() => {
        if (!ttsSupported) return undefined;
        const onVoicesChanged = () => setVoices(getAvailableVoices());
        window.speechSynthesis.addEventListener?.('voiceschanged', onVoicesChanged);
        return () => {
            window.speechSynthesis.removeEventListener?.('voiceschanged', onVoicesChanged);
        };
    }, [ttsSupported]);

    useEffect(() => {
        let active = true;
        mentorApi
            .getCapabilities(repositoryId)
            .then((res) => {
                if (active) setCapabilities(res.data?.data || null);
            })
            .catch(() => {
                // Non-critical capability probe
            });
        return () => {
            active = false;
        };
    }, [repositoryId]);

    useEffect(() => {
        let active = true;
        if (!conversationId) {
            return () => {
                active = false;
            };
        }

        const fetchConv = async () => {
            setLoadingHistory(true);
            try {
                const response = await mentorApi.getConversation(repositoryId, conversationId);
                if (!active) return;
                const data = response.data?.data;
                const savedMessages = data?.messages || [];
                setMessages(savedMessages.length ? savedMessages : [welcomeMessage]);
                if (data?.preferredMode && !focusStart) setMode(data.preferredMode);
                if (data?.preferredLanguage) setLanguage(data.preferredLanguage);
            } catch (error) {
                if (!active) return;
                setErrorMessage(getErrorMessage(error));
                setMessages([welcomeMessage]);
            } finally {
                if (active) setLoadingHistory(false);
            }
        };

        fetchConv();
        return () => {
            active = false;
        };
    }, [repositoryId, conversationId, focusStart]);

    const refreshConversations = useCallback(async () => {
        try {
            const response = await mentorApi.listConversations(repositoryId);
            setConversations(response.data?.data?.conversations || []);
        } catch {
            // Non-critical
        }
    }, [repositoryId]);

    useEffect(() => {
        const timer = setTimeout(() => {
            refreshConversations();
        }, 0);
        return () => clearTimeout(timer);
    }, [refreshConversations]);

    const clearFocus = () => {
        const next = new URLSearchParams(searchParams);
        next.delete('file');
        next.delete('startLine');
        next.delete('endLine');
        next.delete('symbol');
        setSearchParams(next);
    };

    const submitQuestionText = async (rawText) => {
        const value = String(rawText || '').trim();
        if (!value || sending) return;

        setQuestion('');
        setErrorMessage('');
        setSending(true);
        setStreamingMeta(null);

        const focusPayload = focusFile
            ? {
                filePath: focusFile,
                ...(focusStart ? { startLine: Number(focusStart) } : {}),
                ...(focusEnd ? { endLine: Number(focusEnd) } : {}),
                ...(focusSymbol ? { symbolName: focusSymbol } : {}),
            }
            : undefined;

        const streamMsgId = `stream-${Date.now()}`;
        setMessages((current) => [
            ...current,
            { role: 'user', content: value, sources: [] },
            {
                id: streamMsgId,
                role: 'assistant',
                content: '',
                sources: [],
                isStreaming: true,
                mode,
                language: language === 'hinglish' ? 'hinglish' : 'english',
            },
        ]);

        const controller = new AbortController();
        streamAbortRef.current = controller;

        try {
            let finalDonePayload = null;

            await mentorApi.streamMessage(
                repositoryId,
                {
                    question: value,
                    ...(conversationId ? { conversationId } : {}),
                    mode,
                    language,
                    ...(focusPayload ? { focus: focusPayload } : {}),
                },
                {
                    signal: controller.signal,
                    onStatus: (statusPayload) => {
                        if (statusPayload?.stage === 'fallback_retry') {
                            toast(`Retrying with ${statusPayload.provider} (${statusPayload.model})...`);
                        }
                    },
                    onReset: () => {
                        setMessages((curr) =>
                            curr.map((m) => (m.id === streamMsgId ? { ...m, content: '' } : m))
                        );
                    },
                    onMeta: (meta) => {
                        setStreamingMeta(meta);
                        setMessages((curr) =>
                            curr.map((m) =>
                                m.id === streamMsgId
                                    ? {
                                        ...m,
                                        sources: meta.sources || [],
                                        mode: meta.mode || m.mode,
                                        language: meta.language || m.language,
                                    }
                                    : m
                            )
                        );
                    },
                    onToken: (delta) => {
                        setMessages((curr) =>
                            curr.map((m) =>
                                m.id === streamMsgId ? { ...m, content: m.content + delta } : m
                            )
                        );
                    },
                    onDone: (doneData) => {
                        finalDonePayload = doneData;
                    },
                    onError: (err) => {
                        throw err;
                    },
                }
            );

            if (finalDonePayload) {
                if (finalDonePayload.conversationId) {
                    setConversationId(finalDonePayload.conversationId);
                    try {
                        localStorage.setItem(`bodhi-mentor-${repositoryId}`, finalDonePayload.conversationId);
                    } catch {
                        // storage unavailable
                    }
                }

                if (finalDonePayload.persistenceWarning) {
                    toast(finalDonePayload.persistenceWarning);
                }

                setMessages((curr) =>
                    curr.map((m) =>
                        m.id === streamMsgId
                            ? {
                                ...m,
                                content: finalDonePayload.answer || m.content,
                                sources: finalDonePayload.sources || m.sources,
                                verification: finalDonePayload.verification || null,
                                nextSteps: finalDonePayload.nextSteps || [],
                                mode: finalDonePayload.mode || m.mode,
                                language: finalDonePayload.language || m.language,
                                model: finalDonePayload.model,
                                provider: finalDonePayload.provider,
                                fallbackFrom: finalDonePayload.fallbackFrom || null,
                                persistenceWarning: finalDonePayload.persistenceWarning || null,
                                isStreaming: false,
                                justFinished: true,
                            }
                            : m
                    )
                );

                if (finalDonePayload.conversationId) {
                    await refreshConversations();
                }
            }
        } catch (error) {
            if (error?.name === 'AbortError') {
                setMessages((curr) =>
                    curr.map((m) =>
                        m.id === streamMsgId
                            ? {
                                ...m,
                                content: m.content ? `${m.content}\n\n*(Response stopped)*` : '*(Response cancelled)*',
                                isStreaming: false,
                            }
                            : m
                    )
                );
            } else {
                const msg = getErrorMessage(error);
                setErrorMessage(msg);
                toast.error(msg);
                setMessages((curr) => curr.filter((m) => m.id !== streamMsgId));
            }
        } finally {
            streamAbortRef.current = null;
            setSending(false);
            setStreamingMeta(null);
        }
    };

    function handleSubmit(event) {
        event.preventDefault();
        submitQuestionText(question);
    }

    function handleStopStreaming() {
        streamAbortRef.current?.abort();
    }

    function startNewConversation() {
        if (sending) return;
        try {
            localStorage.removeItem(`bodhi-mentor-${repositoryId}`);
        } catch {
            // storage unavailable
        }
        setConversationId('');
        setMessages([welcomeMessage]);
        setQuestion('');
        setErrorMessage('');
    }

    function selectConversation(id) {
        if (id === conversationId || sending) return;
        try {
            localStorage.setItem(`bodhi-mentor-${repositoryId}`, id);
        } catch {
            // storage unavailable
        }
        setConversationId(id);
    }

    async function deleteConversation(id) {
        try {
            await mentorApi.deleteConversation(repositoryId, id);
            if (id === conversationId) {
                startNewConversation();
            }
            await refreshConversations();
            toast.success('Conversation deleted.');
        } catch (err) {
            toast.error(getErrorMessage(err));
        }
    }

    async function renameConversation(id, title) {
        try {
            await mentorApi.renameConversation(repositoryId, id, title);
            await refreshConversations();
        } catch (err) {
            toast.error(getErrorMessage(err));
        }
    }

    function handleKeyDown(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submitQuestionText(question);
        }
    }

    const handleSelectSuggestedQuestion = (q) => {
        setQuestion(q);
        textareaRef.current?.focus();
    };

    const buildSourceExplorerUrl = (source) => {
        const qs = new URLSearchParams({ file: source.path });
        if (source.startLine) {
            qs.set('startLine', String(source.startLine));
            qs.set('line', String(source.startLine));
        }
        if (source.endLine) {
            qs.set('endLine', String(source.endLine));
        }
        return `/repositories/${repositoryId}/explorer?${qs.toString()}`;
    };

    return (
        <RepositoryLayout>
            <div className="flex h-[calc(100vh-3.5rem)] md:h-screen overflow-hidden">
                {/* Conversation sidebar */}
                {sidebarOpen && (
                    <aside className="w-64 shrink-0 border-r border-neutral-200 dark:border-neutral-800 flex flex-col bg-neutral-50 dark:bg-neutral-900/50">
                        <div className="p-3 border-b border-neutral-200 dark:border-neutral-800">
                            <button
                                type="button"
                                className="btn-primary w-full justify-center"
                                onClick={startNewConversation}
                                disabled={sending}
                            >
                                <Plus size={14} />
                                New conversation
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-2 space-y-1">
                            {conversations.length === 0 ? (
                                <p className="text-xs text-neutral-400 dark:text-neutral-500 text-center py-6 px-3">
                                    No saved conversations yet. Start a conversation above.
                                </p>
                            ) : (
                                conversations.map((conv) => (
                                    <ConversationItem
                                        key={conv.conversationId}
                                        conv={conv}
                                        isActive={conv.conversationId === conversationId}
                                        onSelect={selectConversation}
                                        onDelete={deleteConversation}
                                        onRename={renameConversation}
                                    />
                                ))
                            )}
                        </div>

                        <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 space-y-1">
                            <Link
                                to={`/repositories/${repositoryId}/explorer`}
                                className="flex items-center gap-2 text-xs text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 py-1 transition-colors"
                            >
                                <FolderTree size={13} /> File Explorer
                            </Link>
                            <Link
                                to={`/repositories/${repositoryId}/symbols`}
                                className="flex items-center gap-2 text-xs text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 py-1 transition-colors"
                            >
                                <BookOpen size={13} /> Code Symbols
                            </Link>
                        </div>
                    </aside>
                )}

                {/* Main chat area */}
                <div className="flex-1 flex flex-col min-w-0">
                    {/* Chat header + Teaching Mode + Language + Voice Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 shrink-0">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setSidebarOpen((v) => !v)}
                                className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
                                title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
                            >
                                <ChevronRight size={16} className={`transition-transform ${sidebarOpen ? 'rotate-180' : ''}`} />
                            </button>
                            <Sparkles size={18} className="text-accent-500" />
                            <div>
                                <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">AI Mentor</p>
                                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                    Hybrid RAG · Evidence-verified · Streaming
                                </p>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            {/* Mode selector */}
                            <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800 rounded-lg px-2 py-1">
                                <GraduationCap size={13} className="text-neutral-500 shrink-0" />
                                <select
                                    value={mode}
                                    onChange={(e) => setMode(e.target.value)}
                                    disabled={sending}
                                    aria-label="Teaching mode"
                                    className="bg-transparent text-xs text-neutral-800 dark:text-neutral-200 outline-none cursor-pointer"
                                >
                                    {TEACHING_MODES.map((m) => (
                                        <option key={m.id} value={m.id} className="bg-white dark:bg-neutral-900">
                                            {m.label}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Language selector */}
                            <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800 rounded-lg px-2 py-1">
                                <Languages size={13} className="text-neutral-500 shrink-0" />
                                <select
                                    value={language}
                                    onChange={(e) => setLanguage(e.target.value)}
                                    disabled={sending}
                                    aria-label="Response language"
                                    className="bg-transparent text-xs text-neutral-800 dark:text-neutral-200 outline-none cursor-pointer"
                                >
                                    {LANGUAGES.map((l) => (
                                        <option key={l.id} value={l.id} className="bg-white dark:bg-neutral-900">
                                            {l.label}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Voice TTS Settings */}
                            {ttsSupported && (
                                <div className="flex items-center gap-1.5 bg-neutral-100 dark:bg-neutral-800 rounded-lg px-2 py-1 text-xs">
                                    <button
                                        type="button"
                                        onClick={() => setAutoSpeak((v) => !v)}
                                        className={`inline-flex items-center gap-1 ${
                                            autoSpeak
                                                ? 'text-accent-600 dark:text-accent-400 font-medium'
                                                : 'text-neutral-500 dark:text-neutral-400'
                                        }`}
                                        title="Toggle auto-speak for new answers"
                                    >
                                        <Volume2 size={13} />
                                        {autoSpeak ? 'Auto-speak On' : 'Auto-speak'}
                                    </button>
                                    <select
                                        value={speechRate}
                                        onChange={(e) => setSpeechRate(Number(e.target.value))}
                                        aria-label="Speech rate"
                                        className="bg-transparent text-[11px] text-neutral-600 dark:text-neutral-300 outline-none"
                                    >
                                        <option value={0.85} className="bg-white dark:bg-neutral-900">0.85x</option>
                                        <option value={1} className="bg-white dark:bg-neutral-900">1.0x</option>
                                        <option value={1.15} className="bg-white dark:bg-neutral-900">1.15x</option>
                                        <option value={1.3} className="bg-white dark:bg-neutral-900">1.3x</option>
                                    </select>
                                    {voices.length > 0 && (
                                        <select
                                            value={selectedVoiceUri}
                                            onChange={(e) => setSelectedVoiceUri(e.target.value)}
                                            aria-label="Speech voice"
                                            className="bg-transparent text-[11px] text-neutral-600 dark:text-neutral-300 outline-none max-w-[110px]"
                                        >
                                            <option value="" className="bg-white dark:bg-neutral-900">Auto voice</option>
                                            {voices.slice(0, 20).map((v) => (
                                                <option key={v.voiceURI} value={v.voiceURI} className="bg-white dark:bg-neutral-900">
                                                    {v.name} ({v.lang})
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Focused file/lines banner */}
                    {focusFile && (
                        <div className="px-4 py-2 bg-accent-50/70 dark:bg-accent-950/20 border-b border-accent-200 dark:border-accent-800 flex items-center justify-between gap-2 text-xs">
                            <span className="text-accent-800 dark:text-accent-300 truncate">
                                Focused on <code>{focusFile}{focusStart ? `:${focusStart}-${focusEnd || focusStart}` : ''}</code>
                                {focusSymbol ? ` (${focusSymbol})` : ''}
                            </span>
                            <button type="button" onClick={clearFocus} className="text-accent-700 dark:text-accent-300 hover:opacity-75">
                                <X size={14} />
                            </button>
                        </div>
                    )}

                    {/* Messages */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-4" aria-live="polite">
                        {loadingHistory && (
                            <div className="flex items-center justify-center gap-2 py-8 text-neutral-500">
                                <LoaderCircle size={16} className="animate-spin" />
                                <span className="text-sm">Loading conversation...</span>
                            </div>
                        )}

                        {messages.map((message, index) => {
                            const isLast = index === messages.length - 1;
                            return (
                                <div
                                    key={message.id || `${message.role}-${index}`}
                                    className={`flex gap-3 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}
                                >
                                    <div
                                        className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${
                                            message.role === 'assistant'
                                                ? 'bg-accent-100 dark:bg-accent-950/50 text-accent-600 dark:text-accent-400'
                                                : 'bg-neutral-200 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'
                                        }`}
                                    >
                                        {message.role === 'assistant' ? <Bot size={16} /> : <User size={16} />}
                                    </div>

                                    <div
                                        className={`max-w-[84%] rounded-xl px-4 py-3 ${
                                            message.role === 'user'
                                                ? 'bg-accent-600 text-white rounded-tr-sm'
                                                : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-tl-sm'
                                        }`}
                                    >
                                        {message.role === 'user' ? (
                                            <p className="text-sm whitespace-pre-wrap">{message.content}</p>
                                        ) : message.isStreaming && !message.content ? (
                                            <div className="flex items-center gap-2 text-neutral-500 dark:text-neutral-400 py-1">
                                                <LoaderCircle size={14} className="animate-spin" />
                                                <span className="text-xs">
                                                    {streamingMeta
                                                        ? `Retrieved ${streamingMeta.retrieval?.selectedChunks || 0} code chunks across ${streamingMeta.retrieval?.selectedFiles || 0} files — generating explanation...`
                                                        : 'Searching indexed repository chunks & graph...'}
                                                </span>
                                            </div>
                                        ) : (
                                            <RichMarkdown
                                                content={message.content}
                                                repositoryId={repositoryId}
                                                sources={message.sources}
                                            />
                                        )}

                                        {/* Verification & metadata header for assistant */}
                                        {message.role === 'assistant' && !message.isStreaming && (message.verification || message.model) && (
                                            <div className="flex flex-wrap items-center gap-2 mt-2">
                                                <VerificationBadge verification={message.verification} />
                                                {message.mode && (
                                                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 capitalize">
                                                        {message.mode}
                                                    </span>
                                                )}
                                                {message.language && (
                                                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 capitalize">
                                                        {message.language}
                                                    </span>
                                                )}
                                                {message.model && (
                                                    <span className="text-[10px] text-neutral-400 dark:text-neutral-500">
                                                        {message.provider ? `${message.provider} · ` : ''}{message.model}
                                                        {message.fallbackFrom ? ` (fallback from ${message.fallbackFrom.provider})` : ''}
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        {message.persistenceWarning && (
                                            <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                                                {message.persistenceWarning}
                                            </p>
                                        )}

                                        {/* Clickable Sources with line ranges */}
                                        {message.sources?.length > 0 && (
                                            <div className="mt-3 pt-2 border-t border-neutral-200 dark:border-neutral-700">
                                                <p className="text-xs text-neutral-500 dark:text-neutral-400 font-medium flex items-center gap-1 mb-1.5">
                                                    <FileCode2 size={12} />
                                                    Verified repository sources ({message.sources.length})
                                                </p>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {message.sources.map((source, sIdx) => (
                                                        <Link
                                                            key={`${source.path}-${source.startLine || 0}-${sIdx}`}
                                                            to={buildSourceExplorerUrl(source)}
                                                            className="inline-flex items-center gap-1 text-xs bg-neutral-100 dark:bg-neutral-800 hover:bg-accent-50 dark:hover:bg-accent-950/40 text-neutral-700 dark:text-neutral-300 hover:text-accent-700 dark:hover:text-accent-300 px-2 py-1 rounded transition-colors"
                                                            title={`${source.reason || 'Open in Explorer'}${source.symbolName ? ` · Symbol: ${source.symbolName}` : ''}`}
                                                        >
                                                            <span className="font-mono">
                                                                {source.path}
                                                                {source.startLine ? `:${source.startLine}${source.endLine && source.endLine !== source.startLine ? `-${source.endLine}` : ''}` : ''}
                                                            </span>
                                                            <ExternalLink size={10} />
                                                        </Link>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* Voice TTS controls for finished assistant messages */}
                                        {message.role === 'assistant' && !message.isStreaming && message.content && index > 0 && (
                                            <MessageSpeechControls
                                                text={message.content}
                                                language={message.language || 'english'}
                                                speechRate={speechRate}
                                                selectedVoiceUri={selectedVoiceUri}
                                                autoPlay={autoSpeak && Boolean(message.justFinished) && isLast}
                                                isMicActive={isMicActive}
                                            />
                                        )}

                                        {/* Next learning progression chips */}
                                        {isLast && !message.isStreaming && message.nextSteps?.length > 0 && !sending && (
                                            <div className="mt-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                                                <p className="text-[11px] text-neutral-400 dark:text-neutral-500 mb-1.5">
                                                    Suggested next steps:
                                                </p>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {message.nextSteps.map((step) => (
                                                        <button
                                                            key={step}
                                                            type="button"
                                                            onClick={() => submitQuestionText(step)}
                                                            className="text-[11px] px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-accent-400 hover:text-accent-600 dark:hover:text-accent-400 transition-colors"
                                                        >
                                                            {step}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            );
                        })}

                        <div ref={messagesEndRef} />
                    </div>

                    {/* Error banner */}
                    {errorMessage && (
                        <div className="mx-4 mb-2 flex items-center gap-2 p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg" role="alert">
                            <AlertCircle size={15} className="text-red-500 shrink-0" />
                            <span className="text-sm text-red-700 dark:text-red-400">{errorMessage}</span>
                            <button
                                type="button"
                                className="ml-auto text-red-500 hover:text-red-700"
                                onClick={() => setErrorMessage('')}
                            >
                                ×
                            </button>
                        </div>
                    )}

                    {/* Suggested questions (welcome state) */}
                    {messages.length === 1 && messages[0].role === 'assistant' && !sending && (
                        <div className="px-4 pb-2">
                            <div className="flex flex-wrap gap-2">
                                {SUGGESTED_QUESTIONS.map((q) => (
                                    <button
                                        key={q}
                                        type="button"
                                        className="text-xs px-3 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:border-accent-400 hover:text-accent-600 dark:hover:border-accent-500 dark:hover:text-accent-400 transition-colors"
                                        onClick={() => handleSelectSuggestedQuestion(q)}
                                    >
                                        {q}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Input & Voice area */}
                    <div className="px-4 pb-3 shrink-0 bg-white dark:bg-neutral-950 border-t border-neutral-200 dark:border-neutral-800 pt-2.5 space-y-2">
                        <VoiceInputController
                            repositoryId={repositoryId}
                            language={language}
                            disabled={sending || loadingHistory}
                            backendWhisperAvailable={Boolean(capabilities?.ai?.speechToText?.backendWhisperAvailable)}
                            onRecordingActiveChange={setIsMicActive}
                            onTranscriptReady={(text, { autoSend }) => {
                                if (autoSend) {
                                    submitQuestionText(text);
                                } else {
                                    setQuestion((prev) => `${prev ? `${prev} ` : ''}${text}`.trim());
                                    textareaRef.current?.focus();
                                }
                            }}
                        />

                        <form className="flex gap-3 items-end" onSubmit={handleSubmit}>
                            <div className="flex-1 relative">
                                <textarea
                                    ref={textareaRef}
                                    value={question}
                                    onChange={(event) => setQuestion(event.target.value)}
                                    onKeyDown={handleKeyDown}
                                    placeholder={
                                        language === 'hinglish'
                                            ? 'Repository ke baare mein kuch bhi poochein... (Enter to send)'
                                            : 'Ask about this repository in English or Hinglish... (Enter to send, Shift+Enter for new line)'
                                    }
                                    maxLength={3000}
                                    rows={1}
                                    disabled={sending || loadingHistory}
                                    aria-label="Ask Bodhi a question"
                                    className="w-full input-base resize-none py-2.5 min-h-[42px] max-h-32 overflow-y-auto"
                                    style={{ height: 'auto' }}
                                    onInput={(e) => {
                                        e.target.style.height = 'auto';
                                        e.target.style.height = `${Math.min(e.target.scrollHeight, 128)}px`;
                                    }}
                                />
                            </div>

                            {sending ? (
                                <button
                                    type="button"
                                    onClick={handleStopStreaming}
                                    className="btn-secondary shrink-0 h-10 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800"
                                    aria-label="Stop generating"
                                >
                                    <Square size={14} />
                                    Stop
                                </button>
                            ) : (
                                <button
                                    className="btn-primary shrink-0 h-10"
                                    type="submit"
                                    disabled={!question.trim() || loadingHistory}
                                    aria-label="Send message"
                                >
                                    <Send size={16} />
                                </button>
                            )}
                        </form>

                        <p className="text-[11px] text-neutral-400 dark:text-neutral-500">
                            Answers are grounded in indexed repository chunks and verified against files & symbols. Audio is processed via browser speech APIs (never stored permanently).
                        </p>
                    </div>
                </div>
            </div>
        </RepositoryLayout>
    );
}
