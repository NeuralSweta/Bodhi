const { analyzeRepositoryStructure } = require("../services/repositoryAnalyzer");
const { buildFileTree } = require("../services/treeBuilder");
const {
    fetchRepositoryDetails,
    fetchRepositoryTree,
    fetchRepositoryFileContent
} = require("../services/githubService");
const { analyzeImportantFiles } = require("../services/fileAnalyzer");
const { analyzeTechnologyStack } = require("../services/technologyAnalyzer");
const { parseGitHubRepoUrl } = require("../src/utils/githubUrl");

const analyzeRepository = async (req, res) => {
    let parsedRepo;
    try {
        parsedRepo = parseGitHubRepoUrl(req.body?.repoUrl);
    } catch (error) {
        return res.status(error.statusCode || 400).json({
            success: false,
            message: error.message
        });
    }

    const { owner, repo } = parsedRepo;

    try {
        const repositoryData = await fetchRepositoryDetails(owner, repo);

        const treeData = await fetchRepositoryTree(
            owner,
            repo,
            repositoryData.default_branch
        );

        let packageJsonContent = null;

        const packageJsonExists = treeData.tree.some(
            (entry) => entry.path === "package.json" && entry.type === "blob"
        );

        if (packageJsonExists) {
            packageJsonContent = await fetchRepositoryFileContent(
                owner,
                repo,
                "package.json",
                repositoryData.default_branch
            );
        }

        const technologyStack = analyzeTechnologyStack(packageJsonContent);
        const structuredTree = buildFileTree(treeData.tree);
        const repositoryAnalysis = analyzeRepositoryStructure(treeData.tree);
        const importantFiles = analyzeImportantFiles(treeData.tree);

        return res.status(200).json({
            success: true,
            message: "Repository details and file structure fetched successfully",
            repository: {
                name: repositoryData.name,
                fullName: repositoryData.full_name,
                description: repositoryData.description,
                language: repositoryData.language,
                stars: repositoryData.stargazers_count,
                defaultBranch: repositoryData.default_branch
            },
            fileTree: structuredTree,
            analysis: repositoryAnalysis,
            importantFiles,
            technologyStack
        });
    } catch (error) {
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.message
        });
    }
};

module.exports = { analyzeRepository };
