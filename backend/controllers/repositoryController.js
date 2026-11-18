
const {
    analyzeRepositoryStructure
} = require("../services/repositoryAnalyzer");


const { buildFileTree } = require("../services/treeBuilder");

const {
    fetchRepositoryDetails,
    fetchRepositoryTree,
      fetchRepositoryFileContent
} = require("../services/githubService");

const { analyzeImportantFiles } = require("../services/fileAnalyzer");


const {
    analyzeTechnologyStack
} = require("../services/technologyAnalyzer");


const analyzeRepository = async (req, res) => {
    const { repoUrl } = req.body;

    // 1. Check whether URL is provided
    if (!repoUrl) {
        return res.status(400).json({
            success: false,
            message: "GitHub repository URL is required"
        });
    }

    // 2. Validate URL format
    let parsedUrl;

    try {
        parsedUrl = new URL(repoUrl);
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: "Invalid URL format"
        });
    }

    // 3. Validate GitHub domain
    if (
        parsedUrl.protocol !== "https:" ||
        parsedUrl.hostname !== "github.com"
    ) {
        return res.status(400).json({
            success: false,
            message: "Please provide a valid GitHub URL"
        });
    }

    // 4. Extract owner and repository name
    const pathParts = parsedUrl.pathname
        .split("/")
        .filter(Boolean);

    if (pathParts.length !== 2) {
        return res.status(400).json({
            success: false,
            message: "Invalid GitHub repository URL"
        });
    }

    const owner = pathParts[0];
    const repo = pathParts[1].replace(/\.git$/, "");

    // 5. Fetch repository details and build file tree
    try {
        const repositoryData = await fetchRepositoryDetails(
            owner,
            repo
        );

        const treeData = await fetchRepositoryTree(
            owner,
            repo,
            repositoryData.default_branch
        );

        // Fetch root package.json if it exists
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

// Analyze the technologies used in the repository
const technologyStack = analyzeTechnologyStack(packageJsonContent);


        // Convert flat GitHub file list into nested structure
        const structuredTree = buildFileTree(treeData.tree);
      // calculate repository statistics based on the structured tree  
      const repositoryAnalysis = analyzeRepositoryStructure(treeData.tree);

      // Identify important files
const importantFiles = analyzeImportantFiles(treeData.tree);


        // 6. Send response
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
            importantFiles: importantFiles,
            technologyStack: technologyStack
            
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

module.exports = { analyzeRepository };
