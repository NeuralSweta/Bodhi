const path = require("path");

const RESOLVE_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".json"];

/**
 * Resolves a relative JS/TS import specifier against known repository file paths.
 * Never invents targets that do not exist in the repository tree.
 */
const resolveImportSpecifier = (sourceFilePath, specifier, fileByPathMap) => {
    if (!specifier || !specifier.startsWith(".")) {
        return { isExternal: true, targetFile: null };
    }

    const sourceDir = path.posix.dirname(sourceFilePath);
    const baseCandidate = path.posix.normalize(path.posix.join(sourceDir, specifier));

    const candidates = [baseCandidate];

    for (const ext of RESOLVE_EXTENSIONS) {
        candidates.push(`${baseCandidate}${ext}`);
    }
    for (const ext of RESOLVE_EXTENSIONS) {
        candidates.push(path.posix.join(baseCandidate, `index${ext}`));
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
    "index.tsx"
]);

const buildArchitectureSummary = ({ files, symbols, relationships }) => {
    const incomingCounts = new Map();
    const outgoingCounts = new Map();
    const folderEdgesMap = new Map();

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

    const entryPoints = files
        .filter((f) => ENTRY_POINT_NAMES.has(f.name) && f.category !== "test")
        .sort((a, b) => a.path.split("/").length - b.path.split("/").length)
        .slice(0, 20)
        .map((f) => ({
            fileId: f._id,
            path: f.path,
            name: f.name,
            language: f.language,
            importance: f.importance
        }));

    const importantModules = files
        .filter((f) => f.parseStatus === "parsed" || f.importance === "high" || f.importance === "medium")
        .map((f) => ({
            fileId: f._id,
            path: f.path,
            name: f.name,
            language: f.language,
            category: f.category,
            importance: f.importance,
            parseStatus: f.parseStatus,
            incomingCount: incomingCounts.get(f.path) || 0,
            outgoingCount: outgoingCounts.get(f.path) || 0
        }))
        .sort((a, b) => (b.incomingCount + b.outgoingCount) - (a.incomingCount + a.outgoingCount))
        .slice(0, 50);

    const folderRelationships = Array.from(folderEdgesMap.values())
        .sort((a, b) => b.count - a.count);

    return {
        entryPoints,
        importantModules,
        folderRelationships,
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
    buildArchitectureSummary
};
