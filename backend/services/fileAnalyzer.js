
const analyzeImportantFiles = (entries) => {

    const importantFiles = [];

    const importantFileNames = {
        "package.json": "medium",
        "README.md": "medium",
        "server.js": "medium",
        "app.js": "medium",
        "index.js": "medium",
        "main.jsx": "medium",
        "main.js": "medium",
        "App.jsx": "medium",
        "vite.config.js": "medium",
        "next.config.js": "medium",
        "tsconfig.json": "low",
        "requirements.txt": "medium",
        "Dockerfile": "medium"
    };

    for (const entry of entries) {

        // Ignore folders
        if (entry.type !== "blob") {
            continue;
        }

        const fileName = entry.path.split("/").pop();

        if (importantFileNames[fileName]) {

           // Determine whether the file is at the repository root
const isRootFile = !entry.path.includes("/");

// Assign initial priority based on filename
let priority = importantFileNames[fileName];

// Root-level important files receive high priority
if (isRootFile) {
    priority = "high";
}

// Production package manifests receive medium priority
if (
    entry.path.startsWith("packages/") &&
    fileName === "package.json"
) {
    priority = "medium";
}

// Test fixtures and examples receive low priority
const lowerPriorityDirectories = [
    "fixtures/",
    "examples/",
    "__tests__/",
    "test/",
    "tests/"
];

const pathSegments = entry.path.toLowerCase().split("/");

if (
    lowerPriorityDirectories.some(directory =>
        pathSegments.includes(directory.replace("/", ""))
    )
) {
    priority = "low";
}

            importantFiles.push({
                name: fileName,
                path: entry.path,
                url: entry.url,
                priority: priority
            });
        }
    }

    const priorityOrder = {
        high: 1,
        medium: 2,
        low: 3
    };

    importantFiles.sort((a, b) => {
        return priorityOrder[a.priority] - priorityOrder[b.priority];
    });

    return importantFiles;
};

module.exports = {
    analyzeImportantFiles
};
