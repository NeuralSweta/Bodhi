const Repository = require("../../models/Repository");
const RepositoryFile = require("../../models/RepositoryFile");
const CodeSymbol = require("../../models/CodeSymbol");
const CodeRelationship = require("../../models/CodeRelationship");
const ApiError = require("../../utils/ApiError");
const { buildArchitectureSummary } = require("../../intelligence/graph/architectureBuilder");

const getRepositoryArchitecture = async (repositoryId, { page = 1, limit = 200, includeExternal = true } = {}) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const skip = (page - 1) * limit;
    const relFilter = includeExternal
        ? { repositoryId: repository._id }
        : { repositoryId: repository._id, isExternal: false };

    const [files, allSymbolsCount, symbols, allRelationships] = await Promise.all([
        RepositoryFile.find({ repositoryId: repository._id }).lean(),
        CodeSymbol.countDocuments({ repositoryId: repository._id }),
        CodeSymbol.find({ repositoryId: repository._id })
            .sort({ filePath: 1, startLine: 1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        CodeRelationship.find(relFilter).lean()
    ]);

    const summary = buildArchitectureSummary({
        files,
        symbols: Array.from({ length: allSymbolsCount }),
        relationships: allRelationships
    });

    return {
        repositoryId: repository._id,
        fullName: repository.fullName,
        indexingStatus: repository.indexingStatus,
        indexedCommitSha: repository.indexedCommitSha,
        entryPoints: summary.entryPoints,
        importantModules: summary.importantModules,
        folderRelationships: summary.folderRelationships,
        symbols: {
            items: symbols,
            pagination: {
                page,
                limit,
                total: allSymbolsCount,
                totalPages: Math.max(1, Math.ceil(allSymbolsCount / limit))
            }
        },
        relationships: allRelationships,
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

    const query = { repositoryId: repository._id };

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
        CodeSymbol.distinct("type", { repositoryId: repository._id }),
        CodeSymbol.distinct("filePath", { repositoryId: repository._id })
    ]);

    return {
        repositoryId: repository._id,
        items: symbols,
        symbolTypes,
        filePaths: filePaths.slice(0, 100),
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit))
        }
    };
};

module.exports = {
    getRepositoryArchitecture,
    getRepositorySymbols
};
