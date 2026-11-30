const axios = require("axios");
const env = require("../src/config/env");
const ApiError = require("../src/utils/ApiError");

const githubClient = axios.create({
    baseURL: "https://api.github.com",
    timeout: env.GITHUB_TIMEOUT_MS,
    headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Bodhi-Repo-Intelligence",
        ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {})
    }
});

const handleGitHubError = (error, fallbackMessage) => {
    if (error instanceof ApiError) {
        return error;
    }

    if (error.code === "ECONNABORTED") {
        return new ApiError(504, "GitHub API request timed out", "GITHUB_TIMEOUT");
    }

    const status = error.response?.status;
    if (status === 404) {
        return new ApiError(404, "Repository or resource not found on GitHub", "GITHUB_NOT_FOUND");
    }
    if (status === 401) {
        return new ApiError(502, "GitHub API authentication failed", "GITHUB_AUTH_ERROR");
    }
    if (status === 403 || status === 429) {
        const remaining = error.response?.headers?.["x-ratelimit-remaining"];
        if (remaining === "0" || status === 429) {
            return new ApiError(
                429,
                "GitHub API rate limit exceeded. Configure GITHUB_TOKEN in backend/.env for higher limits.",
                "GITHUB_RATE_LIMIT"
            );
        }
        return new ApiError(403, "Access to this GitHub resource was forbidden", "GITHUB_FORBIDDEN");
    }

    return new ApiError(502, fallbackMessage, "GITHUB_API_ERROR");
};

const fetchRepositoryDetails = async (owner, repo) => {
    try {
        const { data } = await githubClient.get(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
        return data;
    } catch (error) {
        throw handleGitHubError(error, "Failed to fetch repository details from GitHub");
    }
};

const fetchBranchCommitSha = async (owner, repo, branch) => {
    try {
        const { data } = await githubClient.get(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(branch)}`
        );
        return data?.commit?.sha || null;
    } catch {
        return null;
    }
};

const fetchRepositoryTree = async (owner, repo, branch) => {
    try {
        const { data } = await githubClient.get(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`
        );
        return data;
    } catch (error) {
        throw handleGitHubError(error, "Failed to fetch repository file structure");
    }
};

const fetchRepositoryFileContent = async (owner, repo, path, branch) => {
    const encodedPath = path
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");

    try {
        const { data } = await githubClient.get(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`
        );

        if (data.type !== "file" || data.encoding !== "base64" || typeof data.content !== "string") {
            throw new ApiError(422, "File content is unavailable or unsupported", "UNSUPPORTED_FILE_CONTENT");
        }

        return Buffer.from(data.content, "base64").toString("utf8");
    } catch (error) {
        throw handleGitHubError(error, "Failed to fetch repository file content");
    }
};

module.exports = {
    fetchRepositoryDetails,
    fetchBranchCommitSha,
    fetchRepositoryTree,
    fetchRepositoryFileContent
};
