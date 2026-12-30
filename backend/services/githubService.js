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

    if (error.name === "CanceledError" || error.code === "ERR_CANCELED") {
        return new ApiError(499, "GitHub request cancelled", "JOB_CANCELLED");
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
        const headers = error.response?.headers || {};
        const remaining = headers["x-ratelimit-remaining"];
        const retryAfter = headers["retry-after"];
        const rateLimitReset = headers["x-ratelimit-reset"];
        const bodyMessage = String(error.response?.data?.message || "");
        const isRateLimit =
            status === 429 ||
            remaining === "0" ||
            Boolean(retryAfter) ||
            /rate\s*limit/i.test(bodyMessage);

        if (isRateLimit) {
            return new ApiError(
                429,
                "GitHub API rate limit exceeded. Configure GITHUB_TOKEN in backend/.env for higher limits.",
                "GITHUB_RATE_LIMIT",
                {
                    ...(retryAfter ? { retryAfter } : {}),
                    ...(rateLimitReset ? { rateLimitReset } : {})
                }
            );
        }
        return new ApiError(403, "Access to this GitHub resource was forbidden", "GITHUB_FORBIDDEN");
    }

    return new ApiError(502, fallbackMessage, "GITHUB_API_ERROR");
};

const isTransientGitHubError = (error) => {
    if (!error || error.name === "CanceledError" || error.code === "ERR_CANCELED") {
        return false;
    }
    const status = error.response?.status;
    if (status === 429 || status === 403 || status === 401 || status === 404) {
        return false;
    }
    if (status >= 500 && status < 600) {
        return true;
    }
    return !error.response && (error.code === "ECONNRESET" || error.code === "ETIMEDOUT" || error.code === "ECONNABORTED");
};

const getWithTransientRetry = async (url, options = {}) => {
    try {
        return await githubClient.get(url, { signal: options.signal });
    } catch (error) {
        if (options.signal?.aborted || !isTransientGitHubError(error)) {
            throw error;
        }
        return githubClient.get(url, { signal: options.signal });
    }
};

const fetchRepositoryDetails = async (owner, repo, options = {}) => {
    try {
        const { data } = await getWithTransientRetry(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
            options
        );
        return data;
    } catch (error) {
        throw handleGitHubError(error, "Failed to fetch repository details from GitHub");
    }
};

const fetchBranchCommitSha = async (owner, repo, branch, options = {}) => {
    try {
        const { data } = await getWithTransientRetry(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(branch)}`,
            options
        );
        return data?.commit?.sha || null;
    } catch (error) {
        if (error.name === "CanceledError" || error.code === "ERR_CANCELED") {
            throw handleGitHubError(error, "GitHub request cancelled");
        }
        return null;
    }
};

const fetchRepositoryTree = async (owner, repo, branch, options = {}) => {
    try {
        const { data } = await getWithTransientRetry(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
            options
        );
        return data;
    } catch (error) {
        throw handleGitHubError(error, "Failed to fetch repository file structure");
    }
};

const fetchRepositoryFileContent = async (owner, repo, path, branch, options = {}) => {
    const encodedPath = path
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");

    try {
        const { data } = await getWithTransientRetry(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
            options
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
    githubClient,
    fetchRepositoryDetails,
    fetchBranchCommitSha,
    fetchRepositoryTree,
    fetchRepositoryFileContent
};
