const Parser = require("web-tree-sitter");

// Note: Ruby WASM in tree-sitter-wasms@0.1.13 triggers an external scanner crash under web-tree-sitter@0.20.8,
// so Ruby is routed through the explicitly labeled fallback extractor in parserRegistry.js instead.
const EXTENSION_GRAMMAR_MAP = {
    js: { key: "javascript", language: "JavaScript", wasm: "tree-sitter-wasms/out/tree-sitter-javascript.wasm" },
    jsx: { key: "javascript", language: "JavaScript", wasm: "tree-sitter-wasms/out/tree-sitter-javascript.wasm" },
    mjs: { key: "javascript", language: "JavaScript", wasm: "tree-sitter-wasms/out/tree-sitter-javascript.wasm" },
    cjs: { key: "javascript", language: "JavaScript", wasm: "tree-sitter-wasms/out/tree-sitter-javascript.wasm" },
    ts: { key: "typescript", language: "TypeScript", wasm: "tree-sitter-wasms/out/tree-sitter-typescript.wasm" },
    mts: { key: "typescript", language: "TypeScript", wasm: "tree-sitter-wasms/out/tree-sitter-typescript.wasm" },
    cts: { key: "typescript", language: "TypeScript", wasm: "tree-sitter-wasms/out/tree-sitter-typescript.wasm" },
    tsx: { key: "tsx", language: "TypeScript", wasm: "tree-sitter-wasms/out/tree-sitter-tsx.wasm" },
    py: { key: "python", language: "Python", wasm: "tree-sitter-wasms/out/tree-sitter-python.wasm" },
    pyw: { key: "python", language: "Python", wasm: "tree-sitter-wasms/out/tree-sitter-python.wasm" },
    java: { key: "java", language: "Java", wasm: "tree-sitter-wasms/out/tree-sitter-java.wasm" },
    c: { key: "c", language: "C", wasm: "tree-sitter-wasms/out/tree-sitter-c.wasm" },
    h: { key: "c", language: "C", wasm: "tree-sitter-wasms/out/tree-sitter-c.wasm" },
    cpp: { key: "cpp", language: "C++", wasm: "tree-sitter-wasms/out/tree-sitter-cpp.wasm" },
    cc: { key: "cpp", language: "C++", wasm: "tree-sitter-wasms/out/tree-sitter-cpp.wasm" },
    cxx: { key: "cpp", language: "C++", wasm: "tree-sitter-wasms/out/tree-sitter-cpp.wasm" },
    hpp: { key: "cpp", language: "C++", wasm: "tree-sitter-wasms/out/tree-sitter-cpp.wasm" },
    hh: { key: "cpp", language: "C++", wasm: "tree-sitter-wasms/out/tree-sitter-cpp.wasm" },
    go: { key: "go", language: "Go", wasm: "tree-sitter-wasms/out/tree-sitter-go.wasm" },
    rs: { key: "rust", language: "Rust", wasm: "tree-sitter-wasms/out/tree-sitter-rust.wasm" },
    cs: { key: "csharp", language: "C#", wasm: "tree-sitter-wasms/out/tree-sitter-c_sharp.wasm" },
    php: { key: "php", language: "PHP", wasm: "tree-sitter-wasms/out/tree-sitter-php.wasm" },
    kt: { key: "kotlin", language: "Kotlin", wasm: "tree-sitter-wasms/out/tree-sitter-kotlin.wasm" },
    kts: { key: "kotlin", language: "Kotlin", wasm: "tree-sitter-wasms/out/tree-sitter-kotlin.wasm" },
    swift: { key: "swift", language: "Swift", wasm: "tree-sitter-wasms/out/tree-sitter-swift.wasm" },
    sh: { key: "bash", language: "Shell", wasm: "tree-sitter-wasms/out/tree-sitter-bash.wasm" },
    bash: { key: "bash", language: "Shell", wasm: "tree-sitter-wasms/out/tree-sitter-bash.wasm" }
};

let initPromise = null;
const languageCache = new Map();

const ensureInitialized = async () => {
    if (!initPromise) {
        initPromise = Parser.init();
    }
    await initPromise;
};

const normalizeExt = (extension) => (extension || "").replace(/^\./, "").toLowerCase();

const getLanguageForExtension = async (extension, options = {}) => {
    const ext = normalizeExt(extension);
    let spec = EXTENSION_GRAMMAR_MAP[ext];
    if (!spec) {
        return null;
    }

    if (ext === "h" && options.resolvedLanguage === "C++") {
        spec = EXTENSION_GRAMMAR_MAP.hpp;
    }

    await ensureInitialized();

    if (!languageCache.has(spec.key)) {
        const wasmPath = require.resolve(spec.wasm);
        const loaded = await Parser.Language.load(wasmPath);
        languageCache.set(spec.key, loaded);
    }

    return {
        grammar: languageCache.get(spec.key),
        languageName: spec.language,
        grammarKey: spec.key
    };
};

const isSupportedExtension = (extension) => {
    const ext = normalizeExt(extension);
    return Boolean(EXTENSION_GRAMMAR_MAP[ext]);
};

const getSupportedGrammars = () => {
    const seen = new Map();
    for (const [ext, spec] of Object.entries(EXTENSION_GRAMMAR_MAP)) {
        if (!seen.has(spec.key)) {
            seen.set(spec.key, {
                grammarKey: spec.key,
                language: spec.language,
                extensions: [],
                capability: "ast"
            });
        }
        seen.get(spec.key).extensions.push(ext);
    }
    return Array.from(seen.values());
};

/**
 * Parses source code with web-tree-sitter and passes the AST tree to callback,
 * ensuring WASM tree memory is always released afterwards.
 */
const withParsedTree = async (sourceCode, extension, callback, options = {}) => {
    const langInfo = await getLanguageForExtension(extension, options);
    if (!langInfo) {
        return null;
    }

    const parser = new Parser();
    parser.setLanguage(langInfo.grammar);
    const tree = parser.parse(String(sourceCode || ""));

    try {
        return await callback(tree, langInfo);
    } finally {
        if (tree) {
            tree.delete();
        }
        parser.delete();
    }
};

module.exports = {
    EXTENSION_GRAMMAR_MAP,
    isSupportedExtension,
    getLanguageForExtension,
    getSupportedGrammars,
    withParsedTree
};
