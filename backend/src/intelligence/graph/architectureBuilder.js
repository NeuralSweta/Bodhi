const path = require("path");

const RESOLVE_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".json", ".py", ".go"];

/**
 * Resolves a relative JS/TS/Python import specifier against known repository file paths.
 * Never invents targets that do not exist in the repository tree.
 */
const resolveImportSpecifier = (sourceFilePath, specifier, fileByPathMap) => {
    if (!specifier) {
        return { isExternal: true, targetFile: null };
    }

    if (specifier.startsWith(".")) {
        const sourceDir = path.posix.dirname(sourceFilePath);
        const baseCandidate = path.posix.normalize(path.posix.join(sourceDir, specifier));

        const candidates = [baseCandidate];
        for (const ext of RESOLVE_EXTENSIONS) {
            candidates.push(`${baseCandidate}${ext}`);
        }
        for (const ext of RESOLVE_EXTENSIONS) {
            candidates.push(path.posix.join(baseCandidate, `index${ext}`));
            candidates.push(path.posix.join(baseCandidate, `__init__.py`));
        }

        for (const candidate of candidates) {
            if (fileByPathMap.has(candidate)) {
                return {
                    isExternal: false,
                    targetFile: fileByPathMap.get(candidate)
                };
            }
        }

        return { isExternal: false, targetFile: null };
    }

    // Python dotted module path resolution (e.g. `app.services.auth` -> `app/services/auth.py`)
    if (sourceFilePath.endsWith(".py") && specifier.includes(".")) {
        const pyPath = specifier.replace(/\./g, "/");
        for (const candidate of [`${pyPath}.py`, `${pyPath}/__init__.py`]) {
            if (fileByPathMap.has(candidate)) {
                return { isExternal: false, targetFile: fileByPathMap.get(candidate) };
            }
        }
    }

    return { isExternal: true, targetFile: null };
};

const getFolderBucket = (filePath) => {
    const parts = filePath.split("/");
    if (parts.length <= 1) {
        return "(root)";
    }
    return parts.slice(0, Math.min(2, parts.length - 1)).join("/");
};

const ENTRY_POINT_NAMES = new Set([
    "server.js",
    "app.js",
    "index.js",
    "main.js",
    "main.jsx",
    "main.ts",
    "main.tsx",
    "App.jsx",
    "App.tsx",
    "index.ts",
    "index.tsx",
    "main.py",
    "app.py",
    "main.go",
    "main.rs"
]);

const classifyArchitecturalLayer = (filePath) => {
    const p = filePath.toLowerCase();
    if (/route|router/.test(p)) return "routes";
    if (/controller/.test(p)) return "controllers";
    if (/service/.test(p)) return "services";
    if (/model|schema|entity/.test(p)) return "models";
    if (/middleware|guard|interceptor/.test(p)) return "middleware";
    if (/job|queue|worker|cron/.test(p)) return "workers";
    if (/parser|extractor|analyzer|chunk|intelligence/.test(p)) return "intelligence";
    if (/auth|jwt|oauth|session/.test(p)) return "auth";
    if (/db|database|mongo|postgres|prisma|sql/.test(p)) return "database";
    if (/page|view|screen/.test(p)) return "ui_pages";
    if (/component|layout|widget/.test(p)) return "ui_components";
    if (/config|env/.test(p)) return "config";
    if (/test|spec/.test(p)) return "tests";
    return "other";
};

const buildArchitectureSummary = ({ files = [], symbols = [], relationships = [], detectedEntryPoints = [] }) => {
    const incomingCounts = new Map();
    const outgoingCounts = new Map();
    const folderEdgesMap = new Map();
    const layerCounts = new Map();
    const layerSamples = new Map();

    for (const file of files) {
        if (file.category === "asset" || file.category === "generated") continue;
        const layer = classifyArchitecturalLayer(file.path);
        layerCounts.set(layer, (layerCounts.get(layer) || 0) + 1);
        if (!layerSamples.has(layer)) layerSamples.set(layer, []);
        if (layerSamples.get(layer).length < 6) {
            layerSamples.get(layer).push(file.path);
        }
    }

    for (const rel of relationships) {
        const src = rel.sourceFilePath;
        outgoingCounts.set(src, (outgoingCounts.get(src) || 0) + 1);

        if (!rel.isExternal && rel.targetFilePath) {
            const dst = rel.targetFilePath;
            incomingCounts.set(dst, (incomingCounts.get(dst) || 0) + 1);

            const srcFolder = getFolderBucket(src);
            const dstFolder = getFolderBucket(dst);
            if (srcFolder !== dstFolder) {
                const edgeKey = `${srcFolder} -> ${dstFolder}`;
                const existing = folderEdgesMap.get(edgeKey) || {
                    sourceFolder: srcFolder,
                    targetFolder: dstFolder,
                    count: 0
                };
                existing.count += 1;
                folderEdgesMap.set(edgeKey, existing);
            }
        }
    }

    const fileByPath = new Map(files.map((f) => [f.path, f]));
    const entryPoints = detectedEntryPoints.length > 0
        ? detectedEntryPoints.map((ep) => {
            const f = fileByPath.get(ep.path);
            return {
                fileId: f?._id || null,
                path: ep.path,
                name: ep.name,
                kind: ep.kind,
                language: ep.language || f?.language || null,
                importance: f?.importance || "high",
                evidence: ep.evidence,
                confidence: ep.confidence,
                line: ep.line || null
            };
        })
        : files
            .filter((f) => ENTRY_POINT_NAMES.has(f.name) && f.category !== "test")
            .sort((a, b) => a.path.split("/").length - b.path.split("/").length)
            .slice(0, 20)
            .map((f) => ({
                fileId: f._id,
                path: f.path,
                name: f.name,
                kind: "runtime_startup",
                language: f.language,
                importance: f.importance,
                evidence: `Conventional filename (${f.name})`,
                confidence: 0.65
            }));

    const importantModules = files
        .filter((f) => f.parseStatus === "parsed" || f.importance === "high" || f.importance === "medium")
        .map((f) => ({
            fileId: f._id,
            path: f.path,
            name: f.name,
            language: f.language,
            category: f.category,
            layer: classifyArchitecturalLayer(f.path),
            importance: f.importance,
            parseStatus: f.parseStatus,
            incomingCount: incomingCounts.get(f.path) || 0,
            outgoingCount: outgoingCounts.get(f.path) || 0
        }))
        .sort((a, b) => (b.incomingCount + b.outgoingCount) - (a.incomingCount + a.outgoingCount))
        .slice(0, 50);

    const folderRelationships = Array.from(folderEdgesMap.values())
        .sort((a, b) => b.count - a.count);

    // Detect potential legacy vs modular split (e.g. root routes/controllers alongside src/modules/)
    const hasModularSrc = files.some((f) => f.path.includes("src/modules/"));
    const legacyCandidates = hasModularSrc
        ? files
            .filter((f) =>
                /(^|\/)(routes|controllers|services)\//.test(f.path) &&
                !f.path.includes("src/") &&
                f.category === "source"
            )
            .map((f) => ({
                path: f.path,
                incomingCount: incomingCounts.get(f.path) || 0
            }))
        : [];

    const layers = Array.from(layerCounts.entries())
        .filter(([name]) => name !== "other")
        .map(([name, count]) => ({
            layer: name,
            fileCount: count,
            sampleFiles: layerSamples.get(name) || []
        }))
        .sort((a, b) => b.fileCount - a.fileCount);

    return {
        entryPoints,
        importantModules,
        folderRelationships,
        architectureSummary: {
            layers,
            hasModularStructure: hasModularSrc,
            legacyVsActiveNotes: hasModularSrc && legacyCandidates.length > 0
                ? `Detected modular architecture under src/modules alongside ${legacyCandidates.length} legacy-style files outside src/.`
                : null,
            legacyCandidateFiles: legacyCandidates.slice(0, 15)
        },
        metadata: {
            totalFilesAnalyzed: files.length,
            parsedFilesCount: files.filter((f) => f.parseStatus === "parsed").length,
            totalSymbols: symbols.length,
            internalDependencies: relationships.filter((r) => !r.isExternal && r.targetFileId).length,
            externalDependencies: relationships.filter((r) => r.isExternal).length
        }
    };
};

module.exports = {
    resolveImportSpecifier,
    classifyArchitecturalLayer,
    buildArchitectureSummary
};
