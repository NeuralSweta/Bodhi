const asyncHandler = require("../../utils/asyncHandler");
const architectureService = require("./architecture.service");

const getArchitecture = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { page, limit, includeExternal, focusPath, relationshipType, relLimit } = req.validated.query || {};

    const result = await architectureService.getRepositoryArchitecture(repositoryId, {
        page,
        limit,
        includeExternal,
        focusPath,
        relationshipType,
        relLimit
    });

    return res.status(200).json({
        success: true,
        data: result
    });
});

const getSymbols = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { page, limit, search, type, filePath, exported } = req.validated.query || {};

    const result = await architectureService.getRepositorySymbols(repositoryId, {
        page,
        limit,
        search,
        type,
        filePath,
        exported
    });

    return res.status(200).json({
        success: true,
        data: result
    });
});

const getStaticGraph = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { indexVersion, includeExternal, relationshipType } = req.validated.query || {};
    const result = await architectureService.getStaticDependencyGraph(repositoryId, {
        indexVersion,
        includeExternal,
        relationshipType
    });
    return res.status(200).json({ success: true, data: result });
});

const getCycles = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { indexVersion, relationshipType } = req.validated.query || {};
    const result = await architectureService.getCircularDependencies(repositoryId, {
        indexVersion,
        relationshipType
    });
    return res.status(200).json({ success: true, data: result });
});

const getImpact = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { targetPath, indexVersion, maxDepth, relationshipType } = req.validated.query || {};
    const result = await architectureService.getReverseImpactAnalysis(repositoryId, {
        targetPath,
        indexVersion,
        maxDepth,
        relationshipType
    });
    return res.status(200).json({ success: true, data: result });
});

const getSnapshotDiff = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { baseVersion, targetVersion, includeExternal } = req.validated.query || {};
    const result = await architectureService.getArchitectureSnapshotDiff(repositoryId, {
        baseVersion,
        targetVersion,
        includeExternal
    });
    return res.status(200).json({ success: true, data: result });
});

const getFlows = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { version, indexVersion, route, maxDepth } = req.validated.query || {};
    const result = await architectureService.getStaticRequestFlows(repositoryId, {
        version,
        indexVersion,
        route,
        maxDepth
    });
    return res.status(200).json({ success: true, data: result });
});

const postChangeReview = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { diff, version, indexVersion, maxDepth } = req.validated.body || {};
    const result = await architectureService.getChangeReview(repositoryId, {
        diff,
        version,
        indexVersion,
        maxDepth
    });
    return res.status(200).json({ success: true, data: result });
});

const getHealth = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { version, indexVersion } = req.validated.query || {};
    const result = await architectureService.getRepositoryHealth(repositoryId, {
        version,
        indexVersion
    });
    return res.status(200).json({ success: true, data: result });
});

module.exports = {
    getArchitecture,
    getSymbols,
    getStaticGraph,
    getCycles,
    getImpact,
    getSnapshotDiff,
    getFlows,
    postChangeReview,
    getHealth
};
