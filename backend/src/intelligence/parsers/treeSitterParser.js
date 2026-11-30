const Parser = require("web-tree-sitter");

const EXTENSION_GRAMMAR_MAP = {
    js: { key: "javascript", language: "JavaScript", wasm: "tree-sitter-wasms/out/tree-sitter-javascript.wasm" },
    jsx: { key: "javascript", language: "JavaScript", wasm: "tree-sitter-wasms/out/tree-sitter-javascript.wasm" },
    mjs: { key: "javascript", language: "JavaScript", wasm: "tree-sitter-wasms/out/tree-sitter-javascript.wasm" },
    cjs: { key: "javascript", language: "JavaScript", wasm: "tree-sitter-wasms/out/tree-sitter-javascript.wasm" },
    ts: { key: "typescript", language: "TypeScript", wasm: "tree-sitter-wasms/out/tree-sitter-typescript.wasm" },
    mts: { key: "typescript", language: "TypeScript", wasm: "tree-sitter-wasms/out/tree-sitter-typescript.wasm" },
    cts: { key: "typescript", language: "TypeScript", wasm: "tree-sitter-wasms/out/tree-sitter-typescript.wasm" },
    tsx: { key: "tsx", language: "TypeScript", wasm: "tree-sitter-wasms/out/tree-sitter-tsx.wasm" }
};

let initPromise = null;
const languageCache = new Map();

const ensureInitialized = async () => {
    if (!initPromise) {
        initPromise = Parser.init();
    }
    await initPromise;
};

const getLanguageForExtension = async (extension) => {
    const ext = (extension || "").replace(/^\./, "").toLowerCase();
    const spec = EXTENSION_GRAMMAR_MAP[ext];
    if (!spec) {
        return null;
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
    const ext = (extension || "").replace(/^\./, "").toLowerCase();
    return Boolean(EXTENSION_GRAMMAR_MAP[ext]);
};

/**
 * Parses source code with web-tree-sitter and passes the AST tree to callback,
 * ensuring WASM tree memory is always released afterwards.
 */
const withParsedTree = async (sourceCode, extension, callback) => {
    const langInfo = await getLanguageForExtension(extension);
    if (!langInfo) {
        return null;
    }

    const parser = new Parser();
    parser.setLanguage(langInfo.grammar);
    const tree = parser.parse(sourceCode);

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
    isSupportedExtension,
    getLanguageForExtension,
    withParsedTree
};
