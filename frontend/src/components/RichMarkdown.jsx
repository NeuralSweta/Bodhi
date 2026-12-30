import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, Check, ExternalLink } from 'lucide-react';
import toast from 'react-hot-toast';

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
                    type="button"
                    onClick={copy}
                    className="text-xs flex items-center gap-1 text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors"
                >
                    {copied ? <><Check size={12} />Copied</> : <><Copy size={12} />Copy</>}
                </button>
            </div>
            <pre className="overflow-x-auto p-3 bg-neutral-50 dark:bg-neutral-900">
                <code className="text-xs font-mono text-neutral-800 dark:text-neutral-200 whitespace-pre">{code}</code>
            </pre>
        </div>
    );
}

const FILE_CITE_RE = /^([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+\.[a-zA-Z0-9]+)(?::L?(\d+)(?:[-–]L?(\d+))?)?$/;

function renderInline(text, repositoryId, knownPaths) {
    const parts = String(text || '').split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g);
    return parts.map((part, i) => {
        if (part.startsWith('`') && part.endsWith('`')) {
            const inner = part.slice(1, -1);
            const match = inner.match(FILE_CITE_RE);
            if (match && repositoryId && (!knownPaths || knownPaths.size === 0 || knownPaths.has(match[1]))) {
                const filePath = match[1];
                const startLine = match[2];
                const endLine = match[3] || startLine;
                const qs = new URLSearchParams({ file: filePath });
                if (startLine) qs.set('startLine', startLine);
                if (endLine) qs.set('endLine', endLine);
                if (startLine) qs.set('line', startLine);
                return (
                    <Link
                        key={i}
                        to={`/repositories/${repositoryId}/explorer?${qs.toString()}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-accent-50 dark:bg-accent-950/40 text-accent-700 dark:text-accent-300 text-xs font-mono rounded hover:underline"
                        title={`Open ${filePath} in Explorer`}
                    >
                        {inner}
                        <ExternalLink size={10} />
                    </Link>
                );
            }
            return (
                <code
                    key={i}
                    className="px-1 py-0.5 bg-neutral-100 dark:bg-neutral-800 text-xs font-mono rounded text-neutral-800 dark:text-neutral-200"
                >
                    {inner}
                </code>
            );
        }
        if (part.startsWith('**') && part.endsWith('**')) {
            return (
                <strong key={i} className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {part.slice(2, -2)}
                </strong>
            );
        }
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
            return <em key={i} className="italic">{part.slice(1, -1)}</em>;
        }
        const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
        if (linkMatch) {
            return (
                <a
                    key={i}
                    href={linkMatch[2]}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent-600 dark:text-accent-400 underline hover:opacity-80"
                >
                    {linkMatch[1]}
                </a>
            );
        }
        return part;
    });
}

export default function RichMarkdown({ content = '', repositoryId = '', sources = [] }) {
    const knownPaths = new Set((sources || []).map((s) => s.path).filter(Boolean));
    const lines = String(content || '').split('\n');
    const elements = [];

    let codeBlock = null;
    let codeLines = [];
    let listItems = [];
    let listType = 'ul';
    let tableRows = [];

    const flushList = () => {
        if (listItems.length === 0) return;
        const Tag = listType === 'ol' ? 'ol' : 'ul';
        const listClass = listType === 'ol'
            ? 'list-decimal list-outside pl-5 space-y-1 my-2 text-sm text-neutral-700 dark:text-neutral-300'
            : 'list-disc list-outside pl-5 space-y-1 my-2 text-sm text-neutral-700 dark:text-neutral-300';
        elements.push(
            <Tag key={`list-${elements.length}`} className={listClass}>
                {listItems.map((item, idx) => (
                    <li key={idx} className="leading-relaxed">{renderInline(item, repositoryId, knownPaths)}</li>
                ))}
            </Tag>
        );
        listItems = [];
    };

    const flushTable = () => {
        if (tableRows.length === 0) return;
        const parsed = tableRows.map((row) =>
            row.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
        );
        const hasSeparator = parsed.length >= 2 && parsed[1].every((c) => /^:?-{2,}:?$/.test(c));
        const headers = hasSeparator ? parsed[0] : null;
        const bodyRows = hasSeparator ? parsed.slice(2) : parsed;

        elements.push(
            <div key={`table-${elements.length}`} className="my-3 overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-700">
                <table className="min-w-full text-xs text-left">
                    {headers && (
                        <thead className="bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200">
                            <tr>
                                {headers.map((h, idx) => (
                                    <th key={idx} className="px-3 py-2 font-semibold">{renderInline(h, repositoryId, knownPaths)}</th>
                                ))}
                            </tr>
                        </thead>
                    )}
                    <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                        {bodyRows.map((row, rIdx) => (
                            <tr key={rIdx} className="bg-white dark:bg-neutral-900/60">
                                {row.map((cell, cIdx) => (
                                    <td key={cIdx} className="px-3 py-2 text-neutral-700 dark:text-neutral-300">
                                        {renderInline(cell, repositoryId, knownPaths)}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        );
        tableRows = [];
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        if (line.trimStart().startsWith('```')) {
            if (codeBlock === null) {
                flushList();
                flushTable();
                codeBlock = line.trimStart().slice(3).trim() || 'code';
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

        // Table rows
        if (/^\s*\|.*\|\s*$/.test(line)) {
            flushList();
            tableRows.push(line.trim());
            continue;
        }
        flushTable();

        // Unordered list
        if (/^\s*[-*•]\s+/.test(line)) {
            if (listType !== 'ul') flushList();
            listType = 'ul';
            listItems.push(line.replace(/^\s*[-*•]\s+/, ''));
            continue;
        }

        // Ordered list
        if (/^\s*\d+\.\s+/.test(line)) {
            if (listType !== 'ol') flushList();
            listType = 'ol';
            listItems.push(line.replace(/^\s*\d+\.\s+/, ''));
            continue;
        }
        flushList();

        if (!line.trim()) {
            elements.push(<div key={`br-${i}`} className="h-1.5" />);
            continue;
        }

        // Blockquotes
        if (line.startsWith('>')) {
            const quoteText = line.replace(/^>\s?/, '');
            elements.push(
                <blockquote
                    key={`bq-${i}`}
                    className="my-2 pl-3 border-l-2 border-amber-400 dark:border-amber-500 text-xs text-neutral-600 dark:text-neutral-300 bg-amber-50/60 dark:bg-amber-950/20 py-1.5 pr-2 rounded-r"
                >
                    {renderInline(quoteText, repositoryId, knownPaths)}
                </blockquote>
            );
            continue;
        }

        // Headings
        if (line.startsWith('#### ')) {
            elements.push(<h4 key={`h4-${i}`} className="text-xs font-bold uppercase tracking-wide text-neutral-700 dark:text-neutral-200 mt-3 mb-1">{renderInline(line.slice(5), repositoryId, knownPaths)}</h4>);
        } else if (line.startsWith('### ')) {
            elements.push(<h3 key={`h3-${i}`} className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mt-3 mb-1">{renderInline(line.slice(4), repositoryId, knownPaths)}</h3>);
        } else if (line.startsWith('## ')) {
            elements.push(<h2 key={`h2-${i}`} className="text-base font-semibold text-neutral-900 dark:text-neutral-100 mt-4 mb-1">{renderInline(line.slice(3), repositoryId, knownPaths)}</h2>);
        } else if (line.startsWith('# ')) {
            elements.push(<h1 key={`h1-${i}`} className="text-lg font-bold text-neutral-900 dark:text-neutral-100 mt-4 mb-1">{renderInline(line.slice(2), repositoryId, knownPaths)}</h1>);
        } else if (/^---+$/.test(line.trim())) {
            elements.push(<hr key={`hr-${i}`} className="my-3 border-neutral-200 dark:border-neutral-800" />);
        } else {
            elements.push(
                <p key={`p-${i}`} className="text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
                    {renderInline(line, repositoryId, knownPaths)}
                </p>
            );
        }
    }

    flushList();
    flushTable();

    if (codeBlock !== null && codeLines.length > 0) {
        elements.push(<CodeBlock key="code-last" language={codeBlock} code={codeLines.join('\n')} />);
    }

    return <div className="space-y-1">{elements}</div>;
}
