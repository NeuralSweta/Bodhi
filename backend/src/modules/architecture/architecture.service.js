const Repository = require("../../models/Repository");
const RepositoryFile = require("../../models/RepositoryFile");
const CodeSymbol = require("../../models/CodeSymbol");
const CodeRelationship = require("../../models/CodeRelationship");
const CodeChunk = require("../../models/CodeChunk");
const ApiError = require("../../utils/ApiError");
const { buildArchitectureSummary } = require("../../intelligence/graph/architectureBuilder");
const {
    buildStaticDependencyGraph,
    detectCircularDependencies,
    analyzeReverseImpact,
    diffArchitectureSnapshots
} = require("../../intelligence/graph/staticGraphAnalyzer");
const { analyzeStaticRequestFlows } = require("../../intelligence/graph/staticFlowAnalyzer");
const { analyzeChangeReview, MAX_DIFF_BYTES } = require("../../intelligence/diff/changeReviewAnalyzer");
const { analyzeRepositoryHealth } = require("../../intelligence/health/repositoryHealthAnalyzer");

const buildVersionFilter = (repository) =>
    repository?.activeIndexVersion
        ? { repositoryId: repository._id, indexVersion: repository.activeIndexVersion }
        : { repositoryId: repository._id };

const getRepositoryArchitecture = async (
    repositoryId,
    { page = 1, limit = 200, includeExternal = true, focusPath = "", relationshipType = "", relLimit = 500 } = {}
) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const baseScope = buildVersionFilter(repository);
    const skip = (page - 1) * limit;

    const relFilter = { ...baseScope };
    if (!includeExternal) {
        relFilter.isExternal = false;
    }
    if (relationshipType && relationshipType !== "all") {
        relFilter.relationshipType = relationshipType;
    }
    if (focusPath) {
        const escaped = focusPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        relFilter.$or = [
            { sourceFilePath: { $regex: escaped, $options: "i" } },
            { targetFilePath: { $regex: escaped, $options: "i" } },
            { targetModule: { $regex: escaped, $options: "i" } }
        ];
    }

    const [files, allSymbolsCount, symbols, totalRelationships, relationships] = await Promise.all([
        RepositoryFile.find({ ...baseScope, category: { $ne: "asset" } })
            .select("_id path name language category importance parseStatus isEntryPoint entryPointKind entryPointEvidence")
            .limit(3000)
            .lean(),
        CodeSymbol.countDocuments(baseScope),
        CodeSymbol.find(baseScope)
            .sort({ filePath: 1, startLine: 1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        CodeRelationship.countDocuments(relFilter),
        CodeRelationship.find(relFilter)
            .sort({ confidence: -1, sourceFilePath: 1 })
            .limit(Math.min(1500, Math.max(50, Number(relLimit) || 500)))
            .lean()
    ]);

    const summary = buildArchitectureSummary({
        files,
        symbols: Array.from({ length: allSymbolsCount }),
        relationships,
        detectedEntryPoints: repository.entryPoints || []
    });

    return {
        repositoryId: repository._id,
        fullName: repository.fullName,
        indexingStatus: repository.indexingStatus,
        activeIndexVersion: repository.activeIndexVersion || null,
        indexedCommitSha: repository.indexedCommitSha,
        entryPoints: summary.entryPoints,
        importantModules: summary.importantModules,
        folderRelationships: summary.folderRelationships,
        architectureSummary: repository.architectureSummary || summary.architectureSummary,
        indexingReport: repository.indexingReport || null,
        symbols: {
            items: symbols,
            pagination: {
                page,
                limit,
                total: allSymbolsCount,
                totalPages: Math.max(1, Math.ceil(allSymbolsCount / limit))
            }
        },
        relationships,
        relationshipsPagination: {
            returned: relationships.length,
            total: totalRelationships,
            truncated: totalRelationships > relationships.length
        },
        metadata: {
            ...summary.metadata,
            treeTruncated: Boolean(repository.treeTruncated)
        }
    };
};

const getRepositorySymbols = async (repositoryId, { page = 1, limit = 50, search = "", type = "", filePath = "", exported } = {}) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const baseScope = buildVersionFilter(repository);
    const query = { ...baseScope };

    if (type && type !== "all") {
        query.type = type;
    }

    if (filePath) {
        query.filePath = filePath;
    }

    if (typeof exported === "boolean") {
        query.exported = exported;
    }

    if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        query.$or = [
            { name: { $regex: escaped, $options: "i" } },
            { signature: { $regex: escaped, $options: "i" } },
            { filePath: { $regex: escaped, $options: "i" } }
        ];
    }

    const skip = (page - 1) * limit;

    const [total, symbols, symbolTypes, filePaths] = await Promise.all([
        CodeSymbol.countDocuments(query),
        CodeSymbol.find(query)
            .sort({ filePath: 1, startLine: 1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        CodeSymbol.distinct("type", baseScope),
        CodeSymbol.distinct("filePath", baseScope)
    ]);

    return {
        repositoryId: repository._id,
        items: symbols,
        symbolTypes,
        filePaths: filePaths.slice(0, 150),
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit))
        }
    };
};

const loadSnapshotGraph = async (repository, requestedVersion = null, { includeExternal = false, relationshipType = "" } = {}) => {
    const version = requestedVersion !== null && requestedVersion !== undefined
        ? Number(requestedVersion)
        : (repository.activeIndexVersion || null);

    if (requestedVersion !== null && requestedVersion !== undefined && (!Number.isInteger(version) || version < 1)) {
        throw new ApiError(400, "Invalid indexVersion parameter", "INVALID_INDEX_VERSION");
    }

    const scope = version ? { repositoryId: repository._id, indexVersion: version } : { repositoryId: repository._id };
    const relFilter = { ...scope };
    if (!includeExternal) relFilter.isExternal = false;
    if (relationshipType && relationshipType !== "all") relFilter.relationshipType = relationshipType;

    const [files, relationships] = await Promise.all([
        RepositoryFile.find({ ...scope, category: { $ne: "asset" } })
            .select("path language category parseStatus isEntryPoint")
            .lean(),
        CodeRelationship.find(relFilter)
            .select("sourceFilePath targetFilePath targetModule isExternal relationshipType confidence evidence line")
            .lean()
    ]);

    if (requestedVersion !== null && requestedVersion !== undefined && files.length === 0 && relationships.length === 0) {
        throw new ApiError(404, `Snapshot indexVersion ${version} not found for this repository`, "SNAPSHOT_NOT_FOUND");
    }

    return buildStaticDependencyGraph({
        repositoryId: repository._id,
        indexVersion: version,
        files,
        relationships,
        includeExternal
    });
};

const getStaticDependencyGraph = async (repositoryId, { indexVersion = null, includeExternal = false, relationshipType = "" } = {}) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }
    return loadSnapshotGraph(repository, indexVersion, { includeExternal, relationshipType });
};

const getCircularDependencies = async (repositoryId, { indexVersion = null, relationshipType = "" } = {}) => {
    const graph = await getStaticDependencyGraph(repositoryId, { indexVersion, includeExternal: false, relationshipType });
    const report = detectCircularDependencies(graph);
    return {
        repositoryId: graph.repositoryId,
        indexVersion: graph.indexVersion,
        ...report
    };
};

const getReverseImpactAnalysis = async (repositoryId, { targetPath, indexVersion = null, maxDepth = 10, relationshipType = "" } = {}) => {
    if (!targetPath || !String(targetPath).trim()) {
        throw new ApiError(400, "targetPath query parameter is required", "MISSING_TARGET_PATH");
    }
    const graph = await getStaticDependencyGraph(repositoryId, { indexVersion, includeExternal: false, relationshipType });
    const result = analyzeReverseImpact(graph, targetPath, { maxDepth });
    return {
        repositoryId: graph.repositoryId,
        indexVersion: graph.indexVersion,
        ...result
    };
};

const getArchitectureSnapshotDiff = async (repositoryId, { baseVersion, targetVersion, includeExternal = false } = {}) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const base = Number(baseVersion);
    const target = Number(targetVersion);
    if (!Number.isInteger(base) || base < 1 || !Number.isInteger(target) || target < 1) {
        throw new ApiError(400, "baseVersion and targetVersion must be positive integers", "INVALID_SNAPSHOT_VERSION");
    }

    const [baseGraph, targetGraph] = await Promise.all([
        loadSnapshotGraph(repository, base, { includeExternal }),
        loadSnapshotGraph(repository, target, { includeExternal })
    ]);

    return diffArchitectureSnapshots({
        baseGraph,
        targetGraph,
        baseVersion: base,
        targetVersion: target
    });
};

const getStaticRequestFlows = async (repositoryId, { version = null, indexVersion = null, route = "", maxDepth = 5 } = {}) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const requestedVersion = version ?? indexVersion ?? null;
    const resolvedVersion = requestedVersion !== null && requestedVersion !== undefined
        ? Number(requestedVersion)
        : (repository.activeIndexVersion || null);

    if (requestedVersion !== null && requestedVersion !== undefined && (!Number.isInteger(resolvedVersion) || resolvedVersion < 1)) {
        throw new ApiError(400, "Invalid version parameter", "INVALID_INDEX_VERSION");
    }

    const scope = resolvedVersion
        ? { repositoryId: repository._id, indexVersion: resolvedVersion }
        : { repositoryId: repository._id };

    const [files, symbols, relationships] = await Promise.all([
        RepositoryFile.find({ ...scope, category: { $ne: "asset" } })
            .select("path language category parseStatus isEntryPoint")
            .lean(),
        CodeSymbol.find(scope)
            .select("_id filePath name type startLine endLine exported")
            .lean(),
        CodeRelationship.find({ ...scope, isExternal: false })
            .select("sourceFilePath targetFilePath targetModule isExternal sourceSymbolId targetSymbolId relationshipType confidence evidence line")
            .lean()
    ]);

    if (requestedVersion !== null && requestedVersion !== undefined && files.length === 0 && relationships.length === 0) {
        throw new ApiError(404, `Snapshot indexVersion ${resolvedVersion} not found for this repository`, "SNAPSHOT_NOT_FOUND");
    }

    const hasPersistedMounts = relationships.some((r) => r.relationshipType === "mounts_route");
    let chunks = [];
    if (!hasPersistedMounts) {
        const routePaths = files
            .map((f) => f.path)
            .filter((p) => /(?:^|\/)(?:routes?|routers?)(?:\/|$)|\.(?:route|routes|router)\.[cm]?[jt]sx?$|routes?\.[cm]?[jt]sx?$/i.test(p || ""));
        if (routePaths.length > 0) {
            chunks = await CodeChunk.find({ ...scope, filePath: { $in: routePaths } })
                .select("filePath startLine endLine content")
                .lean();
        }
    }

    return analyzeStaticRequestFlows({
        repositoryId: repository._id,
        indexVersion: resolvedVersion,
        files,
        symbols,
        relationships,
        chunks,
        routeFilter: route,
        maxDepth
    });
};

const getChangeReview = async (repositoryId, { diff, version = null, indexVersion = null, maxDepth = 10 } = {}) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const requestedVersion = version ?? indexVersion ?? null;
    const resolvedVersion = requestedVersion !== null && requestedVersion !== undefined
        ? Number(requestedVersion)
        : (repository.activeIndexVersion || null);

    if (requestedVersion !== null && requestedVersion !== undefined && (!Number.isInteger(resolvedVersion) || resolvedVersion < 1)) {
        throw new ApiError(400, "Invalid version parameter", "INVALID_INDEX_VERSION");
    }

    const scope = resolvedVersion
        ? { repositoryId: repository._id, indexVersion: resolvedVersion }
        : { repositoryId: repository._id };

    const [graph, symbols, testFiles] = await Promise.all([
        loadSnapshotGraph(repository, requestedVersion, { includeExternal: false }),
        CodeSymbol.find(scope)
            .select("filePath name type startLine endLine exported")
            .lean(),
        RepositoryFile.find({ ...scope, category: "test" })
            .select("path")
            .lean()
    ]);

    try {
        return analyzeChangeReview({
            repositoryId: repository._id,
            indexVersion: resolvedVersion,
            rawDiff: diff,
            graph,
            symbols,
            testPaths: testFiles.map((f) => f.path),
            maxDepth
        });
    } catch (error) {
        if (error && error.statusCode && error.code) {
            throw new ApiError(error.statusCode, error.message, error.code);
        }
        throw error;
    }
};

const getRepositoryHealth = async (repositoryId, { version = null, indexVersion = null } = {}) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const requestedVersion = version ?? indexVersion ?? null;
    const resolvedVersion = requestedVersion !== null && requestedVersion !== undefined
        ? Number(requestedVersion)
        : (repository.activeIndexVersion || null);

    if (requestedVersion !== null && requestedVersion !== undefined && (!Number.isInteger(resolvedVersion) || resolvedVersion < 1)) {
        throw new ApiError(400, "Invalid version parameter", "INVALID_INDEX_VERSION");
    }

    const scope = resolvedVersion
        ? { repositoryId: repository._id, indexVersion: resolvedVersion }
        : { repositoryId: repository._id };

    const [graph, files] = await Promise.all([
        loadSnapshotGraph(repository, requestedVersion, { includeExternal: false }),
        RepositoryFile.find({ ...scope, category: { $ne: "asset" } })
            .select("path category language lineCount")
            .lean()
    ]);

    return analyzeRepositoryHealth({
        repositoryId: repository._id,
        indexVersion: resolvedVersion,
        graph,
        files
    });
};

module.exports = {
    getRepositoryArchitecture,
    getRepositorySymbols,
    getStaticDependencyGraph,
    getCircularDependencies,
    getReverseImpactAnalysis,
    getArchitectureSnapshotDiff,
    getStaticRequestFlows,
    getChangeReview,
    getRepositoryHealth,
    MAX_DIFF_BYTES
};
