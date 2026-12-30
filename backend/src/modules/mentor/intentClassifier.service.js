const HINGLISH_MARKERS = [
    "kya", "kaise", "kahan", "kyu", "kyon", "kaun", "kab", "kitna",
    "samjhao", "samjha", "batao", "bataye", "dikhao", "likha",
    "kar raha", "karta hai", "karti hai", "hota hai", "hoti hai",
    "chal raha", "kaam karta", "iska", "iske", "iski", "isme",
    "yeh", "ye ", "woh", "mein", "aur ", "nahi", "nhi", "matlab",
    "hinglish", "hindi", "bhai", "yaar", "please samjhao"
];

const STOP_WORDS = new Set([
    "the", "and", "for", "with", "from", "that", "this", "what",
    "where", "when", "does", "how", "why", "can", "could", "would",
    "should", "into", "about", "explain", "show", "tell", "please",
    "file", "files", "code", "work", "working", "use", "used", "using",
    "kya", "kaise", "samjhao", "batao", "hai", "hain", "mein", "kar", "raha"
]);

const detectLanguagePreference = (question, requestedLanguage = "auto") => {
    const lower = String(question || "").toLowerCase();

    if (/\b(in english|english mein|answer in english)\b/.test(lower)) {
        return "english";
    }
    if (/\b(in hinglish|hinglish mein|in hindi|hindi mein)\b/.test(lower)) {
        return "hinglish";
    }

    if (requestedLanguage === "english" || requestedLanguage === "hinglish") {
        return requestedLanguage;
    }

    // Devanagari script check
    if (/[\u0900-\u097F]/.test(question || "")) {
        return "hinglish";
    }

    let markerHits = 0;
    for (const marker of HINGLISH_MARKERS) {
        if (lower.includes(marker)) {
            markerHits += 1;
        }
    }

    return markerHits >= 2 || (markerHits === 1 && /\b(ye|yeh|kya|kaise|samjhao|batao|iska)\b/.test(lower))
        ? "hinglish"
        : "english";
};

const extractEntitiesFromQuestion = (question) => {
    const text = String(question || "");

    // File paths like backend/src/app.js or ExplorerPage.jsx
    const pathMatches = text.match(/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+\.[a-zA-Z0-9]+|[a-zA-Z0-9_.-]+\.(?:js|jsx|ts|tsx|py|go|rs|java|cpp|c|h|cs|php|rb|kt|swift|json|md|yml|yaml)/gi) || [];

    // API routes like /api/v1/repositories
    const routeMatches = text.match(/\/[a-zA-Z0-9_:-]+(?:\/[a-zA-Z0-9_:-]+)+/g) || [];

    // Line references like line 42 or lines 10-30 or :42
    const lineNumbers = [];
    const lineRe = /(?:lines?\s+|L|:)(\d{1,5})(?:\s*[-–]\s*(\d{1,5}))?/gi;
    let m;
    while ((m = lineRe.exec(text)) !== null) {
        lineNumbers.push({
            start: Number(m[1]),
            end: m[2] ? Number(m[2]) : Number(m[1])
        });
    }

    // Identifiers (camelCase, PascalCase, snake_case)
    const identifierMatches = text.match(/\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g) || [];
    const tokens = [
        ...new Set(
            identifierMatches
                .map((t) => t.toLowerCase())
                .filter((t) => !STOP_WORDS.has(t))
        )
    ].slice(0, 20);

    const exactSymbols = [
        ...new Set(
            identifierMatches.filter((t) =>
                /[A-Z]/.test(t) || t.includes("_") || t.length >= 5
            ).filter((t) => !STOP_WORDS.has(t.toLowerCase()))
        )
    ].slice(0, 12);

    // Dotted member expressions like Authenticator.prototype.authenticate or strategy.fail (excluding file paths)
    const pathLowerSet = new Set(pathMatches.map((p) => p.toLowerCase()));
    const dottedMatches = text.match(/\b[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+\b/g) || [];
    const dottedSymbols = [
        ...new Set(
            dottedMatches.filter((d) => {
                const lower = d.toLowerCase();
                if (pathLowerSet.has(lower)) return false;
                return !/\.(?:js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|cpp|c|h|cs|php|rb|kt|swift|json|md|yml|yaml)$/i.test(lower);
            })
        )
    ].slice(0, 8);

    return {
        paths: [...new Set(pathMatches)],
        routes: [...new Set(routeMatches)],
        lineNumbers,
        tokens,
        exactSymbols,
        dottedSymbols
    };
};

const classifyQuestionIntent = (question, mode = "beginner", focus = null) => {
    const lower = String(question || "").toLowerCase();

    if (focus?.startLine && focus?.endLine) {
        return "line_by_line";
    }
    if (/line by line|line-by-line|each line|har line/.test(lower)) {
        return "line_by_line";
    }
    if (mode === "debugging" || /\b(bug|error|fail|failing|null|undefined|crash|exception|fix|debug|issue|broken|kyu fail)\b/.test(lower)) {
        return "debugging";
    }
    if (/\b(entry point|entrypoint|where does.*start|execution start|boot|startup|kahan se start)\b/.test(lower)) {
        return "entry_point";
    }
    if (/\b(request|endpoint|api flow|route|lifecycle|controller|middleware|when .* clicked|button is clicked|database.*update)\b/.test(lower)) {
        return "request_lifecycle";
    }
    if (mode === "architecture" || /\b(architect|structure|structured|folder|module|layers|connect|interact|design|overview|purpose of.*repo)\b/.test(lower)) {
        return "architecture";
    }
    if (/\b(where is|defined|called|callers|references|function|class|method|symbol)\b/.test(lower)) {
        return "symbol_lookup";
    }
    if (/\b(what does .* file|this file|explain .*\.js|explain .*\.ts|explain .*\.py)\b/.test(lower) || focus?.filePath) {
        return "file_overview";
    }
    return "onboarding";
};

module.exports = {
    detectLanguagePreference,
    extractEntitiesFromQuestion,
    classifyQuestionIntent
};
