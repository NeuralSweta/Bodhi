const env = require("../../config/env");
const Repository = require("../../models/Repository");
const AnalysisJob = require("../../models/AnalysisJob");
const RepositoryFile = require("../../models/RepositoryFile");
const CodeSymbol = require("../../models/CodeSymbol");
const CodeRelationship = require("../../models/CodeRelationship");
const ApiError = require("../../utils/ApiError");
const { logger } = require("../../utils/logger");
const jobQueue = require("../../jobs/jobQueue");
const {
    fetchRepositoryDetails,
    fetchBranchCommitSha,
    fetchRepositoryTree,
    fetchRepositoryFileContent
} = require("../../../services/githubService");
const { analyzeRepositoryStructure } = require("../../../services/repositoryAnalyzer");
const { analyzeImportantFiles } = require("../../../services/fileAnalyzer");
const { analyzeTechnologyStack } = require("../../../services/technologyAnalyzer");
const { classifyFile } = require("../../intelligence/analyzers/fileClassifier");
const { isSupportedExtension, withParsedTree } = require("../../intelligence/parsers/treeSitterParser");
const { extractFromTree } = require("../../intelligence/extractors/jsExtractor");
const { resolveImportSpecifier } = require("../../intelligence/graph/architectureBuilder");

const IMPORTANCE_WEIGHT = { high: 3, medium: 2, low: 1, none: 0 };

const selectFilesToParse = (fileDocs) => {
    const candidates = fileDocs.filter(
        (f) =>
            isSupportedExtension(f.extension) &&
            f.size <= env.MAX_FILE_SIZE_BYTES
    );

    candidates.sort((a, b) => {
        const impDiff = (IMPORTANCE_WEIGHT[b.importance] || 0) - (IMPORTANCE_WEIGHT[a.importance] || 0);
        if (impDiff !== 0) {
            return impDiff;
        }
        const aIsTest = a.category === "test" ? 1 : 0;
        const bIsTest = b.category === "test" ? 1 : 0;
        if (aIsTest !== bIsTest) {
            return aIsTest - bIsTest;
        }
        return a.path.split("/").length - b.path.split("/").length;
    });

    return candidates.slice(0, env.MAX_PARSE_FILES);
};

const runInBatches = async (items, batchSize, workerFn) => {
    const results = [];
    for (let i = 0; i < items.length; i += batchSize) {
        const batch = items.slice(i, i + batchSize);
        const batchResults = await Promise.all(batch.map(workerFn));
        results.push(...batchResults);
    }
    return results;
};

const enqueueAnalysis = async (repositoryId, { force = false } = {}) => {
    const repository = await Repository.findById(repositoryId);
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const activeJob = await AnalysisJob.findOne({
        repositoryId: repository._id,
        status: { $in: ["queued", "processing"] }
    }).sort({ createdAt: -1 });

    if (activeJob) {
        return {
            alreadyRunning: true,
            job: activeJob.toObject(),
            repositoryId: repository._id
        };
    }

    if (!force && repository.indexingStatus === "completed") {
        const latestCompleted = await AnalysisJob.findOne({
            repositoryId: repository._id,
            status: "completed"
        }).sort({ createdAt: -1 });

        if (latestCompleted) {
            return {
                alreadyRunning: false,
                reused: true,
                job: latestCompleted.toObject(),
                repositoryId: repository._id
            };
        }
    }

    const job = await AnalysisJob.create({
        repositoryId: repository._id,
        status: "queued",
        progress: 0,
        currentStage: "queued"
    });

    repository.indexingStatus = "queued";
    await repository.save();

    jobQueue.enqueue({
        jobId: job._id.toString(),
        repositoryId: repository._id.toString()
    });

    return {
        alreadyRunning: false,
        reused: false,
        job: job.toObject(),
        repositoryId: repository._id
    };
};

const getAnalysisJob = async (repositoryId, jobId) => {
    const job = await AnalysisJob.findOne({ _id: jobId, repositoryId }).lean();
    if (!job) {
        throw new ApiError(404, "Analysis job not found", "JOB_NOT_FOUND");
    }
    return job;
};

const runAnalysisJob = async ({ jobId, repositoryId }) => {
    const job = await AnalysisJob.findById(jobId);
    const repository = await Repository.findById(repositoryId);

    if (!job || !repository) {
        return;
    }

    try {
        job.status = "processing";
        job.startedAt = new Date();
        job.progress = 10;
        job.currentStage = "fetching_metadata";
        await job.save();

        repository.indexingStatus = "processing";
        await repository.save();

        const repoDetails = await fetchRepositoryDetails(repository.owner, repository.name);
        const branch = repoDetails.default_branch || repository.defaultBranch || "main";
        const [commitSha, treeData] = await Promise.all([
            fetchBranchCommitSha(repository.owner, repository.name, branch),
            fetchRepositoryTree(repository.owner, repository.name, branch)
        ]);

        const entries = Array.isArray(treeData.tree) ? treeData.tree : [];

        job.progress = 25;
        job.currentStage = "analyzing_structure";
        job.commitSha = commitSha || treeData.sha || null;
        await job.save();

        const structureStats = analyzeRepositoryStructure(entries);
        const importantFiles = analyzeImportantFiles(entries);

        const packageJsonExists = entries.some(
            (entry) => entry.path === "package.json" && entry.type === "blob"
        );
        let packageJsonContent = null;
        if (packageJsonExists) {
            try {
                packageJsonContent = await fetchRepositoryFileContent(
                    repository.owner,
                    repository.name,
                    "package.json",
                    commitSha || branch
                );
            } catch (err) {
                logger.warn("Could not fetch package.json during analysis", { message: err.message });
            }
        }

        let technologyStack = {
            languages: [],
            frameworks: [],
            libraries: [],
            developmentTools: []
        };
        try {
            technologyStack = analyzeTechnologyStack(packageJsonContent);
        } catch (err) {
            logger.warn("Invalid package.json encountered during analysis", { message: err.message });
        }

        const importanceByPath = new Map(importantFiles.map((f) => [f.path, f.priority]));
        const blobEntries = entries.filter((entry) => entry.type === "blob");

        // Replace snapshot collections for this repository cleanly
        await Promise.all([
            RepositoryFile.deleteMany({ repositoryId: repository._id }),
            CodeSymbol.deleteMany({ repositoryId: repository._id }),
            CodeRelationship.deleteMany({ repositoryId: repository._id })
        ]);

        const filePayloads = blobEntries.map((entry) => {
            const info = classifyFile(entry.path);
            const supported = isSupportedExtension(info.extension);
            return {
                repositoryId: repository._id,
                path: entry.path,
                name: info.name,
                extension: info.extension,
                language: info.language,
                category: info.category,
                size: entry.size || 0,
                contentHash: entry.sha || null,
                importance: importanceByPath.get(entry.path) || "none",
                parseStatus: supported ? "pending" : "unsupported",
                commitSha: commitSha || treeData.sha || null
            };
        });

        const insertedFiles = filePayloads.length > 0
            ? await RepositoryFile.insertMany(filePayloads, { ordered: false })
            : [];

        const fileByPath = new Map(insertedFiles.map((f) => [f.path, f]));
        const selectedToParse = selectFilesToParse(insertedFiles);
        const selectedIds = new Set(selectedToParse.map((f) => f._id.toString()));

        // Mark remaining supported files beyond cap/size limit as skipped
        const skippedIds = insertedFiles
            .filter((f) => f.parseStatus === "pending" && !selectedIds.has(f._id.toString()))
            .map((f) => f._id);

        if (skippedIds.length > 0) {
            await RepositoryFile.updateMany(
                { _id: { $in: skippedIds } },
                { $set: { parseStatus: "skipped" } }
            );
        }

        job.progress = 45;
        job.currentStage = "parsing_source_files";
        job.stats.filesDiscovered = insertedFiles.length;
        await job.save();

        const extractedPerFile = [];
        let parsedCount = 0;
        let failedCount = 0;
        const refToFetch = commitSha || branch;

        await runInBatches(selectedToParse, 5, async (fileDoc) => {
            try {
                const content = await fetchRepositoryFileContent(
                    repository.owner,
                    repository.name,
                    fileDoc.path,
                    refToFetch
                );

                const extracted = await withParsedTree(content, fileDoc.extension, (tree, langInfo) =>
                    extractFromTree(tree, langInfo.languageName)
                );

                if (extracted) {
                    extractedPerFile.push({ fileDoc, extracted });
                    parsedCount += 1;
                    await RepositoryFile.updateOne(
                        { _id: fileDoc._id },
                        { $set: { parseStatus: "parsed" } }
                    );
                } else {
                    await RepositoryFile.updateOne(
                        { _id: fileDoc._id },
                        { $set: { parseStatus: "unsupported" } }
                    );
                }
            } catch (err) {
                failedCount += 1;
                await RepositoryFile.updateOne(
                    { _id: fileDoc._id },
                    { $set: { parseStatus: "failed", parseError: err.message } }
                );
            }
        });

        job.progress = 80;
        job.currentStage = "building_relationships";
        await job.save();

        const symbolPayloads = [];
        for (const { fileDoc, extracted } of extractedPerFile) {
            for (const sym of extracted.symbols) {
                symbolPayloads.push({
                    repositoryId: repository._id,
                    fileId: fileDoc._id,
                    filePath: fileDoc.path,
                    name: sym.name,
                    type: sym.type,
                    language: sym.language,
                    signature: sym.signature,
                    startLine: sym.startLine,
                    endLine: sym.endLine,
                    exported: Boolean(sym.exported),
                    commitSha: commitSha || treeData.sha || null
                });
            }
        }

        const insertedSymbols = symbolPayloads.length > 0
            ? await CodeSymbol.insertMany(symbolPayloads, { ordered: false })
            : [];

        // Map class symbol names per file and globally within the repo for extends resolution
        const symbolByFileAndName = new Map();
        const exportedClassByName = new Map();
        for (const sym of insertedSymbols) {
            symbolByFileAndName.set(`${sym.fileId.toString()}:${sym.name}`, sym);
            if (sym.type === "class" && sym.exported) {
                exportedClassByName.set(sym.name, sym);
            }
        }

        const relationshipPayloads = [];
        const seenRelKeys = new Set();

        for (const { fileDoc, extracted } of extractedPerFile) {
            for (const imp of extracted.imports) {
                const resolved = resolveImportSpecifier(fileDoc.path, imp.specifier, fileByPath);
                const targetFile = resolved.targetFile;
                const relKey = `imports:${fileDoc._id}:${targetFile ? targetFile._id : imp.specifier}`;
                if (seenRelKeys.has(relKey)) {
                    continue;
                }
                seenRelKeys.add(relKey);

                relationshipPayloads.push({
                    repositoryId: repository._id,
                    sourceFileId: fileDoc._id,
                    targetFileId: targetFile ? targetFile._id : null,
                    sourceFilePath: fileDoc.path,
                    targetFilePath: targetFile ? targetFile.path : null,
                    targetModule: imp.specifier,
                    isExternal: resolved.isExternal,
                    relationshipType: "imports",
                    confidence: targetFile || resolved.isExternal ? 1.0 : 0.7,
                    commitSha: commitSha || treeData.sha || null
                });
            }

            for (const her of extracted.heritage) {
                const sourceSymbol = symbolByFileAndName.get(`${fileDoc._id.toString()}:${her.className}`);
                const localTarget = symbolByFileAndName.get(`${fileDoc._id.toString()}:${her.baseName}`);
                const repoTarget = localTarget || exportedClassByName.get(her.baseName) || null;

                relationshipPayloads.push({
                    repositoryId: repository._id,
                    sourceFileId: fileDoc._id,
                    targetFileId: repoTarget ? repoTarget.fileId : null,
                    sourceFilePath: fileDoc.path,
                    targetFilePath: repoTarget ? repoTarget.filePath : null,
                    targetModule: her.baseName,
                    isExternal: !repoTarget,
                    sourceSymbolId: sourceSymbol ? sourceSymbol._id : null,
                    targetSymbolId: repoTarget ? repoTarget._id : null,
                    relationshipType: "extends",
                    confidence: repoTarget ? 0.95 : 0.75,
                    commitSha: commitSha || treeData.sha || null
                });
            }
        }

        const insertedRelationships = relationshipPayloads.length > 0
            ? await CodeRelationship.insertMany(relationshipPayloads, { ordered: false })
            : [];

        repository.description = repoDetails.description || "";
        repository.defaultBranch = branch;
        repository.primaryLanguage = repoDetails.language || null;
        repository.stars = repoDetails.stargazers_count ?? 0;
        repository.totalFiles = structureStats.totalFiles;
        repository.totalFolders = structureStats.totalFolders;
        repository.repositoryType = structureStats.repositoryType;
        repository.languages = structureStats.languages;
        repository.importantFiles = importantFiles;
        repository.technologyStack = technologyStack;
        repository.treeTruncated = Boolean(treeData.truncated);
        repository.indexingStatus = "completed";
        repository.indexedCommitSha = commitSha || treeData.sha || null;
        repository.lastIndexedAt = new Date();
        await repository.save();

        job.status = "completed";
        job.progress = 100;
        job.currentStage = "completed";
        job.completedAt = new Date();
        job.stats = {
            filesDiscovered: insertedFiles.length,
            filesParsed: parsedCount,
            filesFailed: failedCount,
            symbolsExtracted: insertedSymbols.length,
            relationshipsExtracted: insertedRelationships.length
        };
        await job.save();
    } catch (error) {
        logger.error("Repository analysis job failed", {
            jobId,
            repositoryId,
            message: error?.message
        });

        await Promise.all([
            AnalysisJob.updateOne(
                { _id: job._id },
                {
                    $set: {
                        status: "failed",
                        currentStage: "failed",
                        completedAt: new Date(),
                        error: {
                            message: error?.message || "Analysis job failed",
                            code: error?.code || "ANALYSIS_FAILED"
                        }
                    }
                }
            ),
            Repository.updateOne(
                { _id: repository._id },
                { $set: { indexingStatus: "failed" } }
            )
        ]);
    }
};

jobQueue.registerProcessor(runAnalysisJob);

module.exports = {
    enqueueAnalysis,
    getAnalysisJob,
    runAnalysisJob,
    selectFilesToParse
};
