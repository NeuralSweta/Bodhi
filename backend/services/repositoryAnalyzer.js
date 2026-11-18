
const analyzeRepositoryStructure = (entries) => {

    // Separate files and folders
    const files = entries.filter(
        (entry) => entry.type === "blob"
    );

    const folders = entries.filter(
        (entry) => entry.type === "tree"
    );


    
    // Map file extensions to programming languages
    const languageMap = {
        js: "JavaScript",
        jsx: "JavaScript",
        ts: "TypeScript",
        tsx: "TypeScript",
        py: "Python",
        java: "Java",
        cpp: "C++",
        c: "C",
        h: "C",
        go: "Go",
        rs: "Rust",
        rb: "Ruby",
        php: "PHP",
        cs: "C#",
        kt: "Kotlin",
        swift: "Swift"
    };

    // Count files belonging to each language
    const languages = {};

    for (const file of files) {
        const fileName = file.path.split("/").pop();

        const extension = fileName.includes(".")
            ? fileName.split(".").pop().toLowerCase()
            : "";

        const language = languageMap[extension];

        if (language) {
            languages[language] = (languages[language] || 0) + 1;
        }
    }
    
    // List of important project files
    const importantFileNames = [
        "readme.md",
        "package.json",
        "package-lock.json",
        "yarn.lock",
        "pnpm-lock.yaml",
        "requirements.txt",
        "pyproject.toml",
        "pom.xml",
        "build.gradle",
        "cargo.toml",
        "go.mod",
        "dockerfile",
        "docker-compose.yml",
        "tsconfig.json"
    ];

    // Find important files in the repository
    const importantFiles = files
        .filter((file) => {
            const fileName = file.path.split("/").pop().toLowerCase();

            return importantFileNames.includes(fileName);
        })
        .map((file) => file.path);



        // Detect repository architecture
let repositoryType = "single-application";

const rootFolders = folders
    .filter((folder) => !folder.path.includes("/"))
    .map((folder) => folder.path.toLowerCase());

if (
    rootFolders.includes("packages") ||
    rootFolders.includes("apps")
) {
    repositoryType = "monorepo";
}

if (
    rootFolders.includes("frontend") &&
    rootFolders.includes("backend")
) {
    repositoryType = "separate-frontend-backend";
}



    // Return basic repository statistics
   

return {
    repositoryType: repositoryType,
    totalFiles: files.length,
    totalFolders: folders.length,
    languages: languages,
    importantFiles: importantFiles
};


};

module.exports = { analyzeRepositoryStructure };
