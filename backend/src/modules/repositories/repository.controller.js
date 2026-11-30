const asyncHandler = require("../../utils/asyncHandler");
const repositoryService = require("./repository.service");

const createRepository = asyncHandler(async (req, res) => {
    const { repoUrl } = req.validated.body;
    const result = await repositoryService.createOrGetRepository(repoUrl);

    return res.status(result.created ? 201 : 200).json({
        success: true,
        data: {
            repositoryId: result.repository._id,
            created: result.created,
            indexingStatus: result.repository.indexingStatus,
            repository: result.repository,
            latestJob: result.latestJob
        }
    });
});

const getRepository = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const result = await repositoryService.getRepositoryById(repositoryId);

    return res.status(200).json({
        success: true,
        data: result
    });
});

const getRepositoryTree = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { search } = req.validated.query || {};
    const result = await repositoryService.getRepositoryTree(repositoryId, { search });

    return res.status(200).json({
        success: true,
        data: result
    });
});

const getRepositoryStatistics = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const result = await repositoryService.getRepositoryStatistics(repositoryId);

    return res.status(200).json({
        success: true,
        data: result
    });
});

const getRepositoryFileContent = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { path } = req.validated.query;
    const result = await repositoryService.getRepositoryFileContent(repositoryId, path);

    return res.status(200).json({
        success: true,
        data: result
    });
});

module.exports = {
    createRepository,
    getRepository,
    getRepositoryTree,
    getRepositoryStatistics,
    getRepositoryFileContent
};
