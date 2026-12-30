const LANGUAGE_BY_EXTENSION = {
    js: "JavaScript",
    jsx: "JavaScript",
    mjs: "JavaScript",
    cjs: "JavaScript",
    ts: "TypeScript",
    tsx: "TypeScript",
    mts: "TypeScript",
    cts: "TypeScript",
    py: "Python",
    pyw: "Python",
    java: "Java",
    cpp: "C++",
    cc: "C++",
    cxx: "C++",
    hh: "C++",
    hpp: "C++",
    c: "C",
    h: "C",
    go: "Go",
    rs: "Rust",
    rb: "Ruby",
    php: "PHP",
    cs: "C#",
    kt: "Kotlin",
    kts: "Kotlin",
    swift: "Swift",
    html: "HTML",
    htm: "HTML",
    css: "CSS",
    scss: "CSS",
    sql: "SQL",
    sh: "Shell",
    bash: "Shell",
    zsh: "Shell"
};

const CONFIG_FILES = new Set([
    "package.json",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "tsconfig.json",
    "jsconfig.json",
    "vite.config.js",
    "vite.config.ts",
    "next.config.js",
    "next.config.mjs",
    "tailwind.config.js",
    "tailwind.config.cjs",
    "postcss.config.js",
    "eslint.config.js",
    ".eslintrc",
    ".eslintrc.js",
    ".eslintrc.json",
    ".prettierrc",
    ".gitignore",
    ".env.example",
    "dockerfile",
    "docker-compose.yml",
    "docker-compose.yaml",
    "requirements.txt",
    "pyproject.toml",
    "setup.py",
    "setup.cfg",
    "pipfile",
    "cargo.toml",
    "go.mod",
    "go.sum",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "composer.json",
    "gemfile",
    "makefile",
    "cmakelists.txt"
]);

const GENERATED_PATTERNS = [
    /(^|\/)(dist|build|coverage|\.next|out)\//i,
    /\.min\.(js|css)$/i,
    /\.bundle\.(js|css)$/i,
    /\.map$/i
];

const CONFIG_EXTENSIONS = new Set(["json", "yaml", "yml", "toml", "ini", "env", "conf", "xml", "gradle"]);
const DOC_EXTENSIONS = new Set(["md", "mdx", "txt", "rst", "adoc"]);
const ASSET_EXTENSIONS = new Set([
    "png", "jpg", "jpeg", "gif", "svg", "webp", "ico",
    "woff", "woff2", "ttf", "eot", "mp4", "mp3", "wav", "ogg", "pdf", "zip", "wasm"
]);

const CPP_HEADER_PATTERNS = [
    /\bnamespace\s+[A-Za-z_]/,
    /\bclass\s+[A-Za-z_]/,
    /\btemplate\s*</,
    /\bstd::/,
    /\b(public|private|protected)\s*:/,
    /#include\s*<(?:iostream|vector|string|memory|map|unordered_map|algorithm|functional|optional|variant)>/
];

/**
 * Resolves ambiguous `.h` header language (`C` vs `C++`) using explicit override,
 * content heuristics, or repository context.
 */
const resolveHeaderLanguage = ({ content = "", repoHasCpp = false, overrideLanguage = null } = {}) => {
    if (overrideLanguage === "C" || overrideLanguage === "C++") {
        return {
            language: overrideLanguage,
            ambiguous: false,
            reason: "explicit_override"
        };
    }

    if (content && CPP_HEADER_PATTERNS.some((re) => re.test(content))) {
        return {
            language: "C++",
            ambiguous: false,
            reason: "cpp_syntax_markers_in_header"
        };
    }

    if (repoHasCpp) {
        return {
            language: "C++",
            ambiguous: true,
            reason: "inferred_from_cpp_repository_context"
        };
    }

    return {
        language: "C",
        ambiguous: true,
        reason: "default_c_header_without_cpp_markers"
    };
};

const classifyFile = (filePath, options = {}) => {
    const normalized = String(filePath || "").replace(/\\/g, "/");
    const segments = normalized.split("/");
    const name = segments[segments.length - 1] || normalized;
    const lowerName = name.toLowerCase();
    const dotIndex = lowerName.lastIndexOf(".");
    const extension = dotIndex > 0 ? lowerName.slice(dotIndex + 1) : "";

    let language = LANGUAGE_BY_EXTENSION[extension] || null;
    let languageAmbiguous = false;
    let languageResolutionReason = null;

    if (extension === "h") {
        const resolved = resolveHeaderLanguage({
            content: options.content || "",
            repoHasCpp: Boolean(options.repoHasCpp),
            overrideLanguage: options.overrideLanguage || null
        });
        language = resolved.language;
        languageAmbiguous = resolved.ambiguous;
        languageResolutionReason = resolved.reason;
    }

    const lowerSegments = segments.map((s) => s.toLowerCase());
    const inTestDir = lowerSegments.some((s) =>
        s === "test" || s === "tests" || s === "__tests__" || s === "spec" || s === "fixtures"
    );
    const isTestFilename = /\.(test|spec)\.[a-z0-9]+$/i.test(lowerName) || /^test_.*\.py$/i.test(lowerName);
    const isGenerated = GENERATED_PATTERNS.some((pattern) => pattern.test(normalized));

    let category = "other";
    if (inTestDir || isTestFilename) {
        category = "test";
    } else if (isGenerated) {
        category = "generated";
    } else if (CONFIG_FILES.has(lowerName) || CONFIG_EXTENSIONS.has(extension)) {
        category = "config";
    } else if (DOC_EXTENSIONS.has(extension) || lowerName === "license" || lowerName === "changelog") {
        category = "documentation";
    } else if (ASSET_EXTENSIONS.has(extension)) {
        category = "asset";
    } else if (language) {
        category = "source";
    }

    const baseResult = {
        name,
        extension,
        language,
        category
    };

    if (extension === "h" || options.includeAmbiguity) {
        baseResult.languageAmbiguous = languageAmbiguous;
        baseResult.languageResolutionReason = languageResolutionReason;
    }

    return baseResult;
};

module.exports = { classifyFile, resolveHeaderLanguage, LANGUAGE_BY_EXTENSION };
