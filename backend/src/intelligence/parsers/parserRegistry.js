const {
    isSupportedExtension,
    getSupportedGrammars,
    withParsedTree
} = require("./treeSitterParser");
const { extractFromTree } = require("../extractors/jsExtractor");
const { extractPolyglotFromTree } = require("../extractors/polyglotExtractor");
const { classifyFile } = require("../analyzers/fileClassifier");

const JS_TS_KEYS = new Set(["javascript", "typescript", "tsx"]);

const STRUCTURED_CONFIG_FILES = new Set([
    "package.json",
    "requirements.txt",
    "pyproject.toml",
    "go.mod",
    "cargo.toml",
    "dockerfile"
]);

/**
 * Explicit capability matrix documenting what is verified vs fallback-only.
 */
const LANGUAGE_CAPABILITY_MATRIX = [
    { language: "JavaScript", extensions: ["js", "jsx", "mjs", "cjs"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "TypeScript", extensions: ["ts", "tsx", "mts", "cts"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "Python", extensions: ["py", "pyw"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "Java", extensions: ["java"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "C", extensions: ["c", "h"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "C++", extensions: ["cpp", "cc", "cxx", "hpp", "hh", "h"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "Go", extensions: ["go"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "Rust", extensions: ["rs"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "C#", extensions: ["cs"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: false, relationshipExtraction: true, fixtureTested: true },
    { language: "PHP", extensions: ["php"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: false, relationshipExtraction: true, fixtureTested: true },
    { language: "Kotlin", extensions: ["kt", "kts"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "Swift", extensions: ["swift"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: true, callExtraction: true, relationshipExtraction: true, fixtureTested: true },
    { language: "Shell", extensions: ["sh", "bash"], grammarAvailable: true, astParsing: true, symbolExtraction: true, importExtraction: false, callExtraction: false, relationshipExtraction: false, fixtureTested: true },
    { language: "Ruby", extensions: ["rb"], grammarAvailable: true, astParsing: false, symbolExtraction: true, importExtraction: true, callExtraction: false, relationshipExtraction: true, fixtureTested: true, notes: "Uses labeled non-AST fallback due to tree-sitter-ruby.wasm scanner incompatibility with web-tree-sitter@0.20.8" }
];

const getLanguageCapabilityMatrix = () => LANGUAGE_CAPABILITY_MATRIX;

const getParserCapability = (filePath, extension) => {
    const ext = (extension || "").replace(/^\./, "").toLowerCase();
    if (isSupportedExtension(ext)) {
        return {
            supported: true,
            method: "ast",
            description: "Tree-sitter WASM AST parser"
        };
    }

    if (ext === "rb") {
        return {
            supported: true,
            method: "fallback",
            description: "Ruby structured fallback extractor (non-AST; WASM scanner incompatible)"
        };
    }

    const name = String(filePath || "").split("/").pop()?.toLowerCase() || "";
    if (STRUCTURED_CONFIG_FILES.has(name) || name.endsWith(".md") || name.endsWith(".yml") || name.endsWith(".yaml")) {
        return {
            supported: true,
            method: "fallback",
            description: "Structured text/config metadata extractor (non-AST)"
        };
    }

    return {
        supported: false,
        method: "none",
        description: "No parser registered for this file type"
    };
};

const extractRubyFallback = (sourceCode) => {
    const lines = String(sourceCode || "").split(/\r?\n/);
    const symbols = [];
    const imports = [];
    const heritage = [];
    let currentContainer = null;

    lines.forEach((line, idx) => {
        const lineNum = idx + 1;
        const reqMatch = line.match(/^\s*(require|require_relative)\s+['"]([^'"]+)['"]/);
        if (reqMatch) {
            imports.push({ specifier: reqMatch[2], kind: `ruby_${reqMatch[1]}`, line: lineNum });
            return;
        }
        const classMatch = line.match(/^\s*(class|module)\s+([A-Z][A-Za-z0-9_:]*)(?:\s*<\s*([A-Z][A-Za-z0-9_:]*))?/);
        if (classMatch) {
            currentContainer = classMatch[2];
            symbols.push({
                name: currentContainer,
                type: classMatch[1] === "module" ? "module" : "class",
                language: "Ruby",
                signature: line.trim().slice(0, 140),
                startLine: lineNum,
                endLine: lineNum,
                exported: true,
                parseMethod: "fallback",
                confidence: 0.7
            });
            if (classMatch[3]) {
                heritage.push({ className: currentContainer, baseName: classMatch[3], kind: "extends", line: lineNum });
            }
            return;
        }
        const defMatch = line.match(/^\s*def\s+(?:self\.)?([a-zA-Z_][a-zA-Z0-9_?!]*)/);
        if (defMatch) {
            symbols.push({
                name: currentContainer ? `${currentContainer}.${defMatch[1]}` : defMatch[1],
                type: currentContainer ? "method" : "function",
                parentSymbol: currentContainer,
                language: "Ruby",
                signature: line.trim().slice(0, 140),
                startLine: lineNum,
                endLine: lineNum,
                exported: true,
                parseMethod: "fallback",
                confidence: 0.7
            });
        }
    });

    return {
        symbols,
        imports,
        heritage,
        calls: [],
        routes: [],
        hasSyntaxErrors: false,
        parseMethod: "fallback",
        languageName: "Ruby"
    };
};

const extractStructuredFallback = (sourceCode, filePath, languageName) => {
    const lines = String(sourceCode || "").split(/\r?\n/);
    const name = String(filePath || "").split("/").pop()?.toLowerCase() || "";
    const symbols = [];
    const imports = [];

    if (name.endsWith(".rb")) {
        return extractRubyFallback(sourceCode);
    }

    if (name === "package.json") {
        try {
            const pkg = JSON.parse(sourceCode);
            for (const dep of Object.keys(pkg.dependencies || {})) {
                imports.push({ specifier: dep, kind: "npm_dependency", line: 1 });
            }
            for (const scriptName of Object.keys(pkg.scripts || {})) {
                symbols.push({
                    name: `script:${scriptName}`,
                    type: "variable",
                    language: "JSON",
                    signature: `${scriptName}: ${String(pkg.scripts[scriptName]).slice(0, 120)}`,
                    startLine: 1,
                    endLine: Math.min(lines.length, 40),
                    exported: true,
                    parseMethod: "fallback",
                    confidence: 0.85
                });
            }
        } catch {
            // Malformed JSON still indexed as text chunk
        }
    } else if (name.endsWith(".md")) {
        lines.forEach((line, idx) => {
            const match = line.match(/^(#{1,3})\s+(.+)/);
            if (match) {
                symbols.push({
                    name: match[2].trim().slice(0, 100),
                    type: "module",
                    language: "Markdown",
                    signature: line.trim().slice(0, 140),
                    startLine: idx + 1,
                    endLine: idx + 1,
                    exported: true,
                    parseMethod: "fallback",
                    confidence: 0.8
                });
            }
        });
    }

    return {
        symbols,
        imports,
        heritage: [],
        calls: [],
        routes: [],
        hasSyntaxErrors: false,
        parseMethod: "fallback",
        languageName: languageName || "Text"
    };
};

/**
 * Unified polyglot parsing & extraction entry point with `.h` C/C++ disambiguation
 * and explicit fallback labeling.
 */
const parseAndExtract = async (sourceCode, filePath, extension, options = {}) => {
    const info = classifyFile(filePath, {
        content: sourceCode,
        repoHasCpp: Boolean(options.repoHasCpp),
        overrideLanguage: options.overrideLanguage || null
    });
    const ext = (extension || info.extension || "").replace(/^\./, "").toLowerCase();

    if (isSupportedExtension(ext)) {
        const resolvedLanguage = info.language;
        const result = await withParsedTree(
            sourceCode,
            ext,
            (tree, langInfo) => {
                if (JS_TS_KEYS.has(langInfo.grammarKey)) {
                    return {
                        ...extractFromTree(tree, langInfo.languageName),
                        languageName: langInfo.languageName
                    };
                }
                return extractPolyglotFromTree(tree, langInfo.languageName, langInfo.grammarKey);
            },
            { resolvedLanguage }
        );
        if (result && ext === "h") {
            result.languageAmbiguous = info.languageAmbiguous;
            result.languageResolutionReason = info.languageResolutionReason;
        }
        return result;
    }

    const cap = getParserCapability(filePath, ext);
    if (cap.method === "fallback") {
        return extractStructuredFallback(sourceCode, filePath, info.language);
    }

    return null;
};

module.exports = {
    getParserCapability,
    getSupportedGrammars,
    getLanguageCapabilityMatrix,
    parseAndExtract
};
