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
    java: "Java",
    cpp: "C++",
    cc: "C++",
    cxx: "C++",
    c: "C",
    h: "C",
    hpp: "C++",
    go: "Go",
    rs: "Rust",
    rb: "Ruby",
    php: "PHP",
    cs: "C#",
    kt: "Kotlin",
    swift: "Swift",
    html: "HTML",
    css: "CSS",
    scss: "CSS",
    sql: "SQL",
    sh: "Shell"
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
    "cargo.toml",
    "go.mod",
    "pom.xml",
    "build.gradle"
]);

const CONFIG_EXTENSIONS = new Set(["json", "yaml", "yml", "toml", "ini", "env", "conf"]);
const DOC_EXTENSIONS = new Set(["md", "mdx", "txt", "rst", "adoc"]);
const ASSET_EXTENSIONS = new Set([
    "png", "jpg", "jpeg", "gif", "svg", "webp", "ico",
    "woff", "woff2", "ttf", "eot", "mp4", "mp3", "pdf"
]);

const classifyFile = (filePath) => {
    const normalized = String(filePath || "").replace(/\\/g, "/");
    const segments = normalized.split("/");
    const name = segments[segments.length - 1] || normalized;
    const lowerName = name.toLowerCase();
    const dotIndex = lowerName.lastIndexOf(".");
    const extension = dotIndex > 0 ? lowerName.slice(dotIndex + 1) : "";

    const language = LANGUAGE_BY_EXTENSION[extension] || null;

    const lowerSegments = segments.map((s) => s.toLowerCase());
    const inTestDir = lowerSegments.some((s) =>
        s === "test" || s === "tests" || s === "__tests__" || s === "spec" || s === "fixtures"
    );
    const isTestFilename = /\.(test|spec)\.[a-z0-9]+$/i.test(lowerName);

    let category = "other";
    if (inTestDir || isTestFilename) {
        category = "test";
    } else if (CONFIG_FILES.has(lowerName) || CONFIG_EXTENSIONS.has(extension)) {
        category = "config";
    } else if (DOC_EXTENSIONS.has(extension) || lowerName === "license" || lowerName === "changelog") {
        category = "documentation";
    } else if (ASSET_EXTENSIONS.has(extension)) {
        category = "asset";
    } else if (language) {
        category = "source";
    }

    return {
        name,
        extension,
        language,
        category
    };
};

module.exports = { classifyFile };
