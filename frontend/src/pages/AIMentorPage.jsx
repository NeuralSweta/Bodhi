
import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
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
    Copy,
    Check,
    BookOpen,
    FolderTree,
} from 'lucide-react';
import toast from 'react-hot-toast';

import RepositoryLayout from '../components/RepositoryLayout';
import { mentorApi } from '../api/mentorApi';

const welcomeMessage = {
    role: 'assistant',
    content: "I'm Bodhi, your repository mentor. I'll use the indexed repository context — including source files, symbols, and dependency relationships — to answer your questions.\n\nTry asking:\n- How is this project structured?\n- Where is [feature] implemented?\n- How do [FileA] and [FileB] interact?\n- How do I add a new API endpoint?\n- Explain the authentication flow.",
    sources: [],
};

const SUGGESTED_QUESTIONS = [
    "How is this repository structured?",
    "What are the main entry points?",
    "How do the main modules connect?",
    "How do I add a new feature?",
    "What technologies are used?",
];

function getErrorMessage(error) {
    return (
        error.response?.data?.error?.message ||
        error.friendlyMessage ||
        error.message ||
        'Something went wrong. Please try again.'
    );
}

// Simple markdown renderer — handles code blocks, bold, inline code, lists
function MarkdownContent({ content }) {
    const lines = content.split('\n');
    const elements = [];
    let codeBlock = null;
    let codeLines = [];
    let listItems = [];

    const flushList = () => {
        if (listItems.length > 0) {
            elements.push(
                <ul key={`list-${elements.length}`} className="list-disc list-inside space-y-1 my-2 text-sm text-neutral-700 dark:text-neutral-300">
                    {listItems.map((item, i) => <li key={i}>{renderInline(item)}</li>)}
                </ul>
            );
            listItems = [];
        }
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        // Code block start/end
        if (line.startsWith('```')) {
            if (codeBlock === null) {
                flushList();
                codeBlock = line.slice(3).trim() || 'code';
                codeLines = [];
            } else {
                elements.push(
                    <CodeBlock key={`code-${elements.length}`} language={codeBlock} code={codeLines.join('\n')} />
                );
                codeBlock = null;
                codeLines = [];
            }
            continue;
        }

        if (codeBlock !== null) {
            codeLines.push(line);
            continue;
        }

        // List items
        if (line.match(/^[-*•]\s/)) {
            listItems.push(line.replace(/^[-*•]\s/, ''));
            continue;
        }
        flushList();

        if (!line.trim()) {
            elements.push(<div key={`br-${i}`} className="h-2" />);
            continue;
        }

        // Headings
        if (line.startsWith('### ')) {
            elements.push(<h3 key={`h3-${i}`} className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mt-3 mb-1">{line.slice(4)}</h3>);
        } else if (line.startsWith('## ')) {
            elements.push(<h2 key={`h2-${i}`} className="text-base font-semibold text-neutral-900 dark:text-neutral-100 mt-4 mb-1">{line.slice(3)}</h2>);
        } else if (line.startsWith('# ')) {
            elements.push(<h1 key={`h1-${i}`} className="text-lg font-bold text-neutral-900 dark:text-neutral-100 mt-4 mb-1">{line.slice(2)}</h1>);
        } else {
            elements.push(<p key={`p-${i}`} className="text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">{renderInline(line)}</p>);
        }
    }

    flushList();

    // Flush any unclosed code block
    if (codeBlock !== null && codeLines.length > 0) {
        elements.push(
            <CodeBlock key={`code-last`} language={codeBlock} code={codeLines.join('\n')} />
        );
    }

    return <div className="space-y-1">{elements}</div>;
}

function renderInline(text) {
    // Bold **text** and inline `code`
    const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
    return parts.map((part, i) => {
        if (part.startsWith('`') && part.endsWith('`')) {
            return <code key={i} className="px-1 py-0.5 bg-neutral-100 dark:bg-neutral-800 text-xs font-mono rounded text-neutral-700 dark:text-neutral-300">{part.slice(1, -1)}</code>;
        }
        if (part.startsWith('**') && part.endsWith('**')) {
            return <strong key={i} className="font-semibold text-neutral-900 dark:text-neutral-100">{part.slice(2, -2)}</strong>;
        }
        return part;
    });
}

function CodeBlock({ language, code }) {
    const [copied, setCopied] = useState(false);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast.error('Failed to copy code.');
        }
    };

    return (
        <div className="relative group my-3 rounded-lg overflow-hidden border border-neutral-200 dark:border-neutral-700">
            <div className="flex items-center justify-between px-3 py-1.5 bg-neutral-100 dark:bg-neutral-800 border-b border-neutral-200 dark:border-neutral-700">
                <span className="text-xs text-neutral-500 dark:text-neutral-400 font-mono">{language}</span>
                <button
                    onClick={copy}
                    className="text-xs flex items-center gap-1 text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors"
                >
                    {copied ? <><Check size={12} />Copied</> : <><Copy size={12} />Copy</>}
                </button>
            </div>
            <pre className="overflow-x-auto p-3 bg-neutral-50 dark:bg-neutral-900">
                <code className="text-xs font-mono text-neutral-800 dark:text-neutral-200">{code}</code>
            </pre>
        </div>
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
                    onKeyDown={(e) => { if (e.key === 'Enter') handleRename(); if (e.key === 'Escape') setEditing(false); }}
                    onClick={(e) => e.stopPropagation()}
                    autoFocus
                />
            ) : (
                <span
                    className="flex-1 text-xs truncate"
                    onDoubleClick={(e) => { e.stopPropagation(); setEditing(true); setTitle(conv.title || ''); }}
                    title="Double-click to rename"
                >
                    {conv.title || 'Untitled conversation'}
                </span>
            )}
            <button
                className="opacity-0 group-hover:opacity-100 transition-opacity text-neutral-400 hover:text-red-500"
                onClick={(e) => { e.stopPropagation(); onDelete(conv.conversationId); }}
                title="Delete conversation"
            >
                <Trash2 size={13} />
            </button>
        </div>
    );
}

export default function AIMentorPage() {
    const { repositoryId } = useParams();

    const [question, setQuestion] = useState('');
    const [conversationId, setConversationId] = useState(() => {
        try {
            return localStorage.getItem(`bodhi-mentor-${repositoryId}`) || '';
        } catch {
            return '';
        }
    });

    const [messages, setMessages] = useState([welcomeMessage]);
    const [sending, setSending] = useState(false);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [errorMessage, setErrorMessage] = useState('');
    const [conversations, setConversations] = useState([]);
    const [sidebarOpen, setSidebarOpen] = useState(true);

    const messagesEndRef = useRef(null);
    const textareaRef = useRef(null);

    const scrollToBottom = useCallback(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, []);

    useEffect(() => {
        scrollToBottom();
    }, [messages, sending, scrollToBottom]);

    // Load conversation history
    useEffect(() => {
        let active = true;

        if (!conversationId) {
            setMessages([welcomeMessage]);
            return () => { active = false; };
        }

        setLoadingHistory(true);

        mentorApi
            .getConversation(repositoryId, conversationId)
            .then((response) => {
                if (!active) return;
                const savedMessages = response.data?.data?.messages || [];
                setMessages(savedMessages.length ? savedMessages : [welcomeMessage]);
            })
            .catch((error) => {
                if (!active) return;
                setErrorMessage(getErrorMessage(error));
                setMessages([welcomeMessage]);
            })
            .finally(() => {
                if (active) setLoadingHistory(false);
            });

        return () => { active = false; };
    }, [repositoryId, conversationId]);

    // Load conversations list
    const loadConversations = useCallback(async () => {
        try {
            const response = await mentorApi.listConversations(repositoryId);
            setConversations(response.data?.data?.conversations || []);
        } catch {
            // Silently ignore — conversation history is non-critical
        }
    }, [repositoryId]);

    useEffect(() => {
        loadConversations();
    }, [loadConversations]);

    async function handleSubmit(event) {
        event.preventDefault();

        const value = question.trim();
        if (!value || sending) return;

        setQuestion('');
        setErrorMessage('');
        setSending(true);

        setMessages((current) => [
            ...current,
            { role: 'user', content: value, sources: [] },
        ]);

        try {
            const response = await mentorApi.sendMessage(
                repositoryId,
                value,
                conversationId || undefined
            );

            const data = response.data?.data;

            if (!data?.answer || !data?.conversationId) {
                throw new Error('The server returned an incomplete AI response.');
            }

            const nextConversationId = data.conversationId;
            setConversationId(nextConversationId);

            try {
                localStorage.setItem(`bodhi-mentor-${repositoryId}`, nextConversationId);
            } catch { /* storage unavailable */ }

            setMessages((current) => [
                ...current,
                {
                    role: 'assistant',
                    content: data.answer,
                    sources: data.sources || [],
                    model: data.model,
                },
            ]);

            await loadConversations();
        } catch (error) {
            const message = getErrorMessage(error);
            setErrorMessage(message);
            toast.error(message);
        } finally {
            setSending(false);
        }
    }

    function startNewConversation() {
        if (sending) return;
        try {
            localStorage.removeItem(`bodhi-mentor-${repositoryId}`);
        } catch { /* storage unavailable */ }
        setConversationId('');
        setMessages([welcomeMessage]);
        setQuestion('');
        setErrorMessage('');
    }

    async function selectConversation(id) {
        if (id === conversationId || sending) return;
        try {
            localStorage.setItem(`bodhi-mentor-${repositoryId}`, id);
        } catch { /* storage unavailable */ }
        setConversationId(id);
    }

    async function deleteConversation(id) {
        try {
            await mentorApi.deleteConversation(repositoryId, id);
            if (id === conversationId) {
                startNewConversation();
            }
            await loadConversations();
            toast.success('Conversation deleted.');
        } catch (err) {
            toast.error(getErrorMessage(err));
        }
    }

    async function renameConversation(id, title) {
        try {
            await mentorApi.renameConversation(repositoryId, id, title);
            await loadConversations();
        } catch (err) {
            toast.error(getErrorMessage(err));
        }
    }

    function handleKeyDown(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit(e);
        }
    }

    const handleSelectSuggestedQuestion = (q) => {
        setQuestion(q);
        textareaRef.current?.focus();
    };

    return (
        <RepositoryLayout>
            <div className="flex h-[calc(100vh-3.5rem)] overflow-hidden">
                {/* Conversation sidebar */}
                {sidebarOpen && (
                    <aside className="w-64 shrink-0 border-r border-neutral-200 dark:border-neutral-800 flex flex-col bg-neutral-50 dark:bg-neutral-900/50">
                        <div className="p-3 border-b border-neutral-200 dark:border-neutral-800">
                            <button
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
                    {/* Chat header */}
                    <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 shrink-0">
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => setSidebarOpen((v) => !v)}
                                className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
                                title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
                            >
                                <ChevronRight size={16} className={`transition-transform ${sidebarOpen ? 'rotate-180' : ''}`} />
                            </button>
                            <Sparkles size={18} className="text-accent-500" />
                            <div>
                                <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">AI Mentor</p>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400">Repository-aware assistant · Groq AI</p>
                            </div>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                Ready
                            </span>
                        </div>
                    </div>

                    {/* Messages */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-4" aria-live="polite">
                        {loadingHistory && (
                            <div className="flex items-center justify-center gap-2 py-8 text-neutral-500">
                                <LoaderCircle size={16} className="animate-spin" />
                                <span className="text-sm">Loading conversation...</span>
                            </div>
                        )}

                        {messages.map((message, index) => (
                            <div
                                key={`${message.role}-${index}`}
                                className={`flex gap-3 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}
                            >
                                {/* Avatar */}
                                <div className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${
                                    message.role === 'assistant'
                                        ? 'bg-accent-100 dark:bg-accent-950/50 text-accent-600 dark:text-accent-400'
                                        : 'bg-neutral-200 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'
                                }`}>
                                    {message.role === 'assistant' ? <Bot size={16} /> : <User size={16} />}
                                </div>

                                {/* Bubble */}
                                <div className={`max-w-[80%] rounded-xl px-4 py-3 ${
                                    message.role === 'user'
                                        ? 'bg-accent-600 text-white rounded-tr-sm'
                                        : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-tl-sm'
                                }`}>
                                    {message.role === 'user' ? (
                                        <p className="text-sm">{message.content}</p>
                                    ) : (
                                        <MarkdownContent content={message.content} />
                                    )}

                                    {/* Sources */}
                                    {message.sources?.length > 0 && (
                                        <div className="mt-3 pt-2 border-t border-neutral-200 dark:border-neutral-700">
                                            <p className="text-xs text-neutral-500 dark:text-neutral-400 font-medium flex items-center gap-1 mb-1.5">
                                                <FileCode2 size={12} />
                                                Sources used
                                            </p>
                                            <div className="space-y-1">
                                                {message.sources.map((source) => (
                                                    <div key={source.path} className="flex items-start gap-1.5">
                                                        <code className="text-xs bg-neutral-100 dark:bg-neutral-800 px-1.5 py-0.5 rounded text-neutral-600 dark:text-neutral-400">
                                                            {source.path}
                                                        </code>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {message.model && (
                                        <p className="text-[10px] text-neutral-400 dark:text-neutral-500 mt-2">
                                            {message.model}
                                        </p>
                                    )}
                                </div>
                            </div>
                        ))}

                        {/* Loading indicator */}
                        {sending && (
                            <div className="flex gap-3">
                                <div className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center bg-accent-100 dark:bg-accent-950/50 text-accent-600 dark:text-accent-400">
                                    <Bot size={16} />
                                </div>
                                <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl rounded-tl-sm px-4 py-3">
                                    <div className="flex items-center gap-2 text-neutral-500 dark:text-neutral-400">
                                        <LoaderCircle size={14} className="animate-spin" />
                                        <span className="text-sm">Reading repository context...</span>
                                    </div>
                                </div>
                            </div>
                        )}

                        <div ref={messagesEndRef} />
                    </div>

                    {/* Error banner */}
                    {errorMessage && (
                        <div className="mx-4 mb-2 flex items-center gap-2 p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg" role="alert">
                            <AlertCircle size={15} className="text-red-500 shrink-0" />
                            <span className="text-sm text-red-700 dark:text-red-400">{errorMessage}</span>
                            <button
                                className="ml-auto text-red-500 hover:text-red-700"
                                onClick={() => setErrorMessage('')}
                            >
                                ×
                            </button>
                        </div>
                    )}

                    {/* Suggested questions (only on welcome screen) */}
                    {messages.length === 1 && messages[0].role === 'assistant' && !sending && (
                        <div className="px-4 pb-2">
                            <div className="flex flex-wrap gap-2">
                                {SUGGESTED_QUESTIONS.map((q) => (
                                    <button
                                        key={q}
                                        className="text-xs px-3 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:border-accent-400 hover:text-accent-600 dark:hover:border-accent-500 dark:hover:text-accent-400 transition-colors"
                                        onClick={() => handleSelectSuggestedQuestion(q)}
                                    >
                                        {q}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Input area */}
                    <div className="px-4 pb-4 shrink-0 bg-white dark:bg-neutral-950 border-t border-neutral-200 dark:border-neutral-800 pt-3">
                        <form className="flex gap-3 items-end" onSubmit={handleSubmit}>
                            <div className="flex-1 relative">
                                <textarea
                                    ref={textareaRef}
                                    value={question}
                                    onChange={(event) => setQuestion(event.target.value)}
                                    onKeyDown={handleKeyDown}
                                    placeholder="Ask about this repository... (Enter to send, Shift+Enter for new line)"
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

                            <button
                                className="btn-primary shrink-0 h-10"
                                type="submit"
                                disabled={!question.trim() || sending || loadingHistory}
                                aria-label="Send message"
                            >
                                {sending ? (
                                    <LoaderCircle size={16} className="animate-spin" />
                                ) : (
                                    <Send size={16} />
                                )}
                            </button>
                        </form>

                        <p className="text-[11px] text-neutral-400 dark:text-neutral-500 mt-2">
                            Answers are grounded in indexed repository files and relationships. Always verify critical changes against source code.
                        </p>
                    </div>
                </div>
            </div>
        </RepositoryLayout>
    );
}
