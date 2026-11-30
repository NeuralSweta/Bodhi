const RepositoryFile = require("../../models/RepositoryFile");
const CodeSymbol = require("../../models/CodeSymbol");
const CodeRelationship = require("../../models/CodeRelationship");
const env = require("../../config/env");
const repositoryService = require("../repositories/repository.service");

const STOP_WORDS = new Set([
    "the", "and", "for", "with", "from", "that", "this", "what",
    "where", "when", "does", "how", "why", "can", "could", "would",
    "should", "into", "about", "explain", "show", "tell", "please",
    "file", "files", "code", "work", "working", "use", "used"
]);

const tokenize = (value) => [
    ...new Set(
        String(value || "")
            .toLowerCase()
            .match(/[a-zA-Z0-9_./-]{2,}/g)
            ?.filter((token) => !STOP_WORDS.has(token)) || []
    )
].slice(0, 15);

const escapeRegex = (value) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isCoreFile = (file) => {
    const name = file.name.toLowerCase();
    const path = file.path.toLowerCase();

    return (
        name === "readme" ||
        name.startsWith("readme.") ||
        name === "package.json" ||
        name === "pyproject.toml" ||
        name === "requirements.txt" ||
        name === "cargo.toml" ||
        name === "go.mod" ||
        name === "pom.xml" ||
        name === "build.gradle" ||
        name === "dockerfile" ||
        name === "docker-compose.yml" ||
        path === ".github/workflows"
    );
};

const scoreFile = (file, tokens, importantPaths) => {
    let score = 0;
    const path = file.path.toLowerCase();
    const name = file.name.toLowerCase();

    if (file.importance === "high") score += 12;
    if (file.importance === "medium") score += 5;
    if (file.category === "documentation") score += 7;
    if (file.category === "config") score += 4;
    if (file.category === "source") score += 3;
    if (isCoreFile(file)) score += 10;
    if (importantPaths.has(file.path)) score += 15;

    for (const token of tokens) {
        if (name.includes(token)) score += 8;
        if (path.includes(token)) score += 4;
    }

    return score;
};

const buildMentorContext = async (repository, question) => {
    const repositoryId = repository._id;
    const tokens = tokenize(question);

    const importantPaths = new Set(
        (repository.importantFiles || []).map((file) => file.path)
    );

    const searchConditions = [
        { importance: "high" },
        { category: "documentation" },
        { category: "config" }
    ];

    for (const token of tokens) {
        const expression = new RegExp(escapeRegex(token), "i");
        searchConditions.push(
            { name: expression },
            { path: expression }
        );
    }

    const fileRecords = await RepositoryFile.find({
        repositoryId,
        category: { $ne: "asset" },
        $or: searchConditions
    })
        .limit(500)
        .lean();

    const rankedFiles = fileRecords
        .map((file) => ({
            ...file,
            relevanceScore: scoreFile(file, tokens, importantPaths)
        }))
        .sort((a, b) => b.relevanceScore - a.relevanceScore);

    const symbolConditions = tokens.map((token) => ({
        name: new RegExp(escapeRegex(token), "i")
    }));

    const symbols = symbolConditions.length
        ? await CodeSymbol.find({
            repositoryId,
            $or: symbolConditions
        })
            .select("name type filePath signature startLine endLine exported")
            .limit(100)
            .lean()
        : [];

    const selectedFiles = [];
    const selectedPaths = new Set();

    for (const file of rankedFiles) {
        if (selectedFiles.length >= 5) break;

        if (!selectedPaths.has(file.path)) {
            selectedFiles.push(file);
            selectedPaths.add(file.path);
        }
    }

    // Include important files even if lexical retrieval did not select them.
    for (const important of (repository.importantFiles || [])) {
        if (selectedFiles.length >= 5) break;
        if (!important.path || selectedPaths.has(important.path)) continue;

        const file = fileRecords.find((item) => item.path === important.path);
        if (file) {
            selectedFiles.push(file);
            selectedPaths.add(file.path);
        }
    }

    const selectedSymbols = symbols.filter((symbol) =>
        selectedPaths.has(symbol.filePath)
    );

    const relationships = selectedPaths.size
        ? await CodeRelationship.find({
            repositoryId,
            $or: [
                { sourceFilePath: { $in: [...selectedPaths] } },
                { targetFilePath: { $in: [...selectedPaths] } }
            ]
        })
            .select("sourceFilePath targetFilePath targetModule isExternal relationshipType confidence")
            .limit(120)
            .lean()
        : [];

    const sourceSections = [];
    const sources = [];
    let remainingChars = env.MENTOR_MAX_CONTEXT_CHARS;

    for (const file of selectedFiles) {
        if (remainingChars <= 0) break;

        try {
            const result = await repositoryService.getRepositoryFileContent(
                repositoryId,
                file.path
            );

            const maxFileChars = Math.min(5500, remainingChars);
            const content = String(result.content || "").slice(0, maxFileChars);

            if (!content.trim()) continue;

            const section =
                `FILE: ${file.path}\n` +
                `LANGUAGE: ${file.language || "unknown"}\n` +
                `CATEGORY: ${file.category}\n` +
                `CONTENT:\n${content}`;

            sourceSections.push(section);
            sources.push({
                path: file.path,
                reason: "Selected using repository metadata and question relevance."
            });

            remainingChars -= section.length;
        } catch {
            // A single inaccessible GitHub file should not break the whole chat.
            continue;
        }
    }

    const symbolSection = selectedSymbols.length
        ? "RELEVANT CODE SYMBOLS:\n" +
          selectedSymbols.map((symbol) =>
              `${symbol.type} ${symbol.name} in ${symbol.filePath}` +
              `${symbol.startLine ? ` (line ${symbol.startLine})` : ""}` +
              `${symbol.signature ? ` — ${symbol.signature}` : ""}`
          ).join("\n")
        : "No matching code symbols were retrieved.";

    const relationshipSection = relationships.length
        ? "FILE RELATIONSHIPS:\n" +
          relationships.map((item) =>
              `${item.sourceFilePath} --${item.relationshipType}--> ` +
              `${item.targetFilePath || item.targetModule}` +
              `${item.isExternal ? " (external dependency)" : ""}`
          ).join("\n")
        : "No file relationships were retrieved for the selected files.";

    const repositorySection = [
        `Repository: ${repository.fullName}`,
        `Description: ${repository.description || "Not provided"}`,
        `Primary language: ${repository.primaryLanguage || "Unknown"}`,
        `Default branch: ${repository.defaultBranch}`,
        `Repository type: ${repository.repositoryType || "Unknown"}`,
        `Total indexed files: ${repository.totalFiles || 0}`,
        `Technology stack: ${JSON.stringify(repository.technologyStack || {})}`
    ].join("\n");

    const context = [
        "REPOSITORY METADATA:",
        repositorySection,
        symbolSection,
        relationshipSection,
        "RETRIEVED SOURCE FILES:",
        sourceSections.join("\n\n")
    ].join("\n\n").slice(0, env.MENTOR_MAX_CONTEXT_CHARS);

    return {
        context,
        sources,
        retrieval: {
            candidateFiles: fileRecords.length,
            selectedFiles: sources.length,
            matchingSymbols: selectedSymbols.length,
            relationships: relationships.length
        }
    };
};

module.exports = { buildMentorContext };
