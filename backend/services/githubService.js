const fetchRepositoryDetails = async (owner, repo) => {

    const apiUrl = `https://api.github.com/repos/${owner}/${repo}`;

    const response = await fetch(apiUrl);

    if (!response.ok) {
        throw new Error("Failed to fetch repository details from GitHub");
    }

    const data = await response.json();

    return data;
};
const fetchRepositoryTree = async (owner, repo, branch) => {

    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`;

    const response = await fetch(apiUrl);

    if (!response.ok) {
        throw new Error("Failed to fetch repository file structure");
    }

    const data = await response.json();

    return data;
};


const fetchRepositoryFileContent = async (owner, repo, path, branch) => {

    const encodedPath = path
        .split("/")
        .map(segment => encodeURIComponent(segment))
        .join("/");

    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;

    const response = await fetch(apiUrl);

    if (!response.ok) {
        throw new Error("Failed to fetch repository file content");
    }

    const data = await response.json();

    if (data.type !== "file" || data.encoding !== "base64" || !data.content) {
        throw new Error("File content is unavailable or unsupported");
    }

    return Buffer.from(data.content, "base64").toString("utf8");
};

module.exports = {
    fetchRepositoryDetails,
    fetchRepositoryTree,
     fetchRepositoryFileContent
};