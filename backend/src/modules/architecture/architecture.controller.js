const asyncHandler = require("../../utils/asyncHandler");
const architectureService = require("./architecture.service");

const getArchitecture = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { page, limit, includeExternal } = req.validated.query || {};

    const result = await architectureService.getRepositoryArchitecture(repositoryId, {
        page,
        limit,
        includeExternal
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

module.exports = {
    getArchitecture,
    getSymbols
};
