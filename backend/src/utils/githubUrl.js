const ApiError = require("./ApiError");

const VALID_SEGMENT = /^[A-Za-z0-9_.-]+$/;

/**
 * Validates and extracts owner/repo from a GitHub HTTPS repository URL.
 * Reused across legacy and v1 endpoints so validation rules stay consistent.
 */
const parseGitHubRepoUrl = (repoUrl) => {
    if (!repoUrl || typeof repoUrl !== "string") {
        throw new ApiError(400, "GitHub repository URL is required", "MISSING_REPO_URL");
    }

    const trimmed = repoUrl.trim();
    let parsedUrl;

    try {
        parsedUrl = new URL(trimmed);
    } catch {
        throw new ApiError(400, "Invalid URL format", "INVALID_URL");
    }

    if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "github.com") {
        throw new ApiError(400, "Please provide a valid GitHub URL", "INVALID_GITHUB_HOST");
    }

    const pathParts = parsedUrl.pathname.split("/").filter(Boolean);

    if (pathParts.length !== 2) {
        throw new ApiError(400, "Invalid GitHub repository URL", "INVALID_GITHUB_PATH");
    }

    const owner = pathParts[0];
    const repo = pathParts[1].replace(/\.git$/, "");

    if (!owner || !repo || !VALID_SEGMENT.test(owner) || !VALID_SEGMENT.test(repo)) {
        throw new ApiError(400, "Invalid GitHub owner or repository name", "INVALID_GITHUB_PATH");
    }

    return {
        owner,
        repo,
        normalizedUrl: `https://github.com/${owner}/${repo}`
    };
};

module.exports = { parseGitHubRepoUrl };
