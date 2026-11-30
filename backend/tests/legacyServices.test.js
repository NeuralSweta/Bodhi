const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { buildFileTree } = require("../services/treeBuilder");
const { analyzeRepositoryStructure } = require("../services/repositoryAnalyzer");
const { analyzeImportantFiles } = require("../services/fileAnalyzer");
const { analyzeTechnologyStack } = require("../services/technologyAnalyzer");

describe("Existing reusable analysis services", () => {
    const sampleEntries = [
        { path: "package.json", type: "blob" },
        { path: "README.md", type: "blob" },
        { path: "backend", type: "tree" },
        { path: "backend/server.js", type: "blob" },
        { path: "frontend", type: "tree" },
        { path: "frontend/src", type: "tree" },
        { path: "frontend/src/App.jsx", type: "blob" }
    ];

    it("buildFileTree builds nested folder/file hierarchy", () => {
        const tree = buildFileTree(sampleEntries);
        assert.equal(tree.length, 4);
        const backendNode = tree.find((n) => n.name === "backend");
        assert.equal(backendNode.type, "folder");
        assert.equal(backendNode.children[0].name, "server.js");
        assert.equal(backendNode.children[0].type, "file");
    });

    it("analyzeRepositoryStructure counts files, folders, languages, and repo type", () => {
        const result = analyzeRepositoryStructure(sampleEntries);
        assert.equal(result.repositoryType, "separate-frontend-backend");
        assert.equal(result.totalFiles, 4);
        assert.equal(result.totalFolders, 3);
        assert.equal(result.languages.JavaScript, 2);
    });

    it("analyzeImportantFiles assigns root high priority before nested medium priority", () => {
        const important = analyzeImportantFiles(sampleEntries);
        assert.equal(important[0].priority, "high");
        assert.ok(important.some((f) => f.path === "backend/server.js" && f.priority === "medium"));
    });

    it("analyzeTechnologyStack detects frameworks, libraries, and devTools from package.json", () => {
        const stack = analyzeTechnologyStack(JSON.stringify({
            dependencies: { express: "^5.3.0", mongoose: "^9.0.0" },
            devDependencies: { vite: "^6.0.0", typescript: "^5.0.0" }
        }));
        assert.deepEqual(stack.frameworks, ["Express.js"]);
        assert.deepEqual(stack.libraries, ["Mongoose"]);
        assert.deepEqual(stack.developmentTools, ["Vite"]);
        assert.deepEqual(stack.languages, ["TypeScript"]);
    });
});
