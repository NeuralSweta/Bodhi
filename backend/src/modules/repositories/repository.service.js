const Repository = require("../../models/Repository");
const AnalysisJob = require("../../models/AnalysisJob");
const RepositoryFile = require("../../models/RepositoryFile");
const ApiError = require("../../utils/ApiError");
const { parseGitHubRepoUrl } = require("../../utils/githubUrl");
const {
    fetchRepositoryDetails,
    fetchRepositoryFileContent
} = require("../../../services/githubService");
const { buildFileTree } = require("../../../services/treeBuilder");

const buildVersionScope = (repository) =>
    repository?.activeIndexVersion
        ? { repositoryId: repository._id, indexVersion: repository.activeIndexVersion }
        : { repositoryId: repository._id };

const createOrGetRepository = async (repoUrl) => {
    const { owner, repo, normalizedUrl } = parseGitHubRepoUrl(repoUrl);
    const githubData = await fetchRepositoryDetails(owner, repo);

    const existing = await Repository.findOne({ githubRepoId: githubData.id });

    if (existing) {
        existing.owner = githubData.owner?.login || owner;
        existing.name = githubData.name || repo;
        existing.fullName = githubData.full_name || `${owner}/${repo}`;
        existing.repoUrl = githubData.html_url || normalizedUrl;
        existing.description = githubData.description || "";
        existing.defaultBranch = githubData.default_branch || "main";
        existing.primaryLanguage = githubData.language || null;
        existing.stars = githubData.stargazers_count ?? 0;
        existing.repoSizeKb = githubData.size ?? existing.repoSizeKb ?? 0;
        await existing.save();

        const latestJob = await AnalysisJob.findOne({ repositoryId: existing._id })
            .sort({ createdAt: -1 })
            .lean();

        return {
            created: false,
            repository: existing.toObject(),
            latestJob
        };
    }

    const createdRepo = await Repository.create({
        owner: githubData.owner?.login || owner,
        name: githubData.name || repo,
        fullName: githubData.full_name || `${owner}/${repo}`,
        githubRepoId: githubData.id,
        repoUrl: githubData.html_url || normalizedUrl,
        description: githubData.description || "",
        defaultBranch: githubData.default_branch || "main",
        primaryLanguage: githubData.language || null,
        stars: githubData.stargazers_count ?? 0,
        repoSizeKb: githubData.size ?? 0,
        indexingStatus: "pending"
    });

    return {
        created: true,
        repository: createdRepo.toObject(),
        latestJob: null
    };
};

const getRepositoryById = async (repositoryId) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const latestJob = await AnalysisJob.findOne({ repositoryId })
        .sort({ createdAt: -1 })
        .lean();

    return {
        repository,
        latestJob
    };
};

const enrichTreeNodes = (nodes, fileByPath) =>
    nodes.map((node) => {
        if (node.type === "file") {
            const meta = fileByPath.get(node.path);
            return {
                ...node,
                fileId: meta?._id || null,
                extension: meta?.extension || "",
                language: meta?.language || null,
                category: meta?.category || "other",
                importance: meta?.importance || "none",
                parseStatus: meta?.parseStatus || "pending",
                skipReason: meta?.skipReason || null,
                chunkCoverage: meta?.chunkCoverage || "none",
                isEntryPoint: Boolean(meta?.isEntryPoint),
                size: meta?.size || 0
            };
        }
        return {
            ...node,
            children: enrichTreeNodes(node.children || [], fileByPath)
        };
    });

const getRepositoryTree = async (repositoryId, { search = "" } = {}) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const query = buildVersionScope(repository);
    if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        query.path = { $regex: escaped, $options: "i" };
    }

    const files = await RepositoryFile.find(query)
        .select("_id path extension language category importance parseStatus skipReason chunkCoverage isEntryPoint size")
        .sort({ path: 1 })
        .lean();

    const fileByPath = new Map(files.map((f) => [f.path, f]));
    const rawTree = buildFileTree(files.map((f) => ({ path: f.path, type: "blob" })));
    const fileTree = enrichTreeNodes(rawTree, fileByPath);

    return {
        repositoryId: repository._id,
        fullName: repository.fullName,
        defaultBranch: repository.defaultBranch,
        indexingStatus: repository.indexingStatus,
        activeIndexVersion: repository.activeIndexVersion || null,
        treeTruncated: repository.treeTruncated,
        totalMatchingFiles: files.length,
        fileTree,
        importantFiles: repository.importantFiles || []
    };
};

const getRepositoryStatistics = async (repositoryId) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const matchScope = buildVersionScope(repository);

    const [categoryAgg, parseStatusAgg] = await Promise.all([
        RepositoryFile.aggregate([
            { $match: matchScope },
            { $group: { _id: "$category", count: { $sum: 1 } } }
        ]),
        RepositoryFile.aggregate([
            { $match: matchScope },
            { $group: { _id: "$parseStatus", count: { $sum: 1 } } }
        ])
    ]);

    const fileCategories = {};
    for (const item of categoryAgg) {
        fileCategories[item._id || "other"] = item.count;
    }

    const parseSummary = {};
    for (const item of parseStatusAgg) {
        parseSummary[item._id || "pending"] = item.count;
    }

    return {
        repositoryId: repository._id,
        fullName: repository.fullName,
        indexingStatus: repository.indexingStatus,
        activeIndexVersion: repository.activeIndexVersion || null,
        indexedCommitSha: repository.indexedCommitSha,
        lastIndexedAt: repository.lastIndexedAt,
        totalFiles: repository.totalFiles,
        totalFolders: repository.totalFolders,
        repositoryType: repository.repositoryType,
        languageDistribution: repository.languages || {},
        fileCategories,
        parseSummary,
        technologyStack: repository.technologyStack || {
            languages: [],
            frameworks: [],
            libraries: [],
            developmentTools: []
        },
        importantFiles: repository.importantFiles || [],
        entryPoints: repository.entryPoints || [],
        architectureSummary: repository.architectureSummary || null,
        indexingReport: repository.indexingReport || null,
        embeddingMetadata: repository.embeddingMetadata || null,
        treeTruncated: Boolean(repository.treeTruncated)
    };
};

const getRepositoryFileContent = async (repositoryId, filePath) => {
    const repository = await Repository.findById(repositoryId).lean();
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const normalizedPath = String(filePath || "").replace(/^\/+/, "");
    const query = {
        ...buildVersionScope(repository),
        path: normalizedPath
    };

    const fileRecord = await RepositoryFile.findOne(query)
        .select("+indexedContent")
        .lean();

    if (!fileRecord) {
        throw new ApiError(404, "File not found in indexed repository", "FILE_NOT_FOUND");
    }

    if (fileRecord.category === "asset") {
        throw new ApiError(422, "Binary or asset files cannot be displayed as text", "BINARY_FILE_UNSUPPORTED");
    }

    const ref = repository.indexedCommitSha || repository.defaultBranch;

    if (typeof fileRecord.indexedContent === "string" && fileRecord.indexedContent.length > 0) {
        const { indexedContent, ...safeFile } = fileRecord;
        return {
            file: safeFile,
            ref,
            content: indexedContent,
            cached: true
        };
    }

    const content = await fetchRepositoryFileContent(
        repository.owner,
        repository.name,
        fileRecord.path,
        ref
    );

    const { indexedContent: _ignored, ...safeFile } = fileRecord;
    return {
        file: safeFile,
        ref,
        content,
        cached: false
    };
};

module.exports = {
    buildVersionScope,
    createOrGetRepository,
    getRepositoryById,
    getRepositoryTree,
    getRepositoryStatistics,
    getRepositoryFileContent
};
