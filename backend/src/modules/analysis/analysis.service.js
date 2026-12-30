const env = require("../../config/env");
const Repository = require("../../models/Repository");
const AnalysisJob = require("../../models/AnalysisJob");
const RepositoryFile = require("../../models/RepositoryFile");
const CodeSymbol = require("../../models/CodeSymbol");
const CodeRelationship = require("../../models/CodeRelationship");
const CodeChunk = require("../../models/CodeChunk");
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
const {
    getParserCapability,
    getLanguageCapabilityMatrix,
    parseAndExtract
} = require("../../intelligence/parsers/parserRegistry");
const { chunkSourceFileWithReport } = require("../../intelligence/chunking/astChunker");
const { detectEntryPoints } = require("../../intelligence/analyzers/entryPointDetector");
const { resolveImportSpecifier, buildArchitectureSummary } = require("../../intelligence/graph/architectureBuilder");
const { getActiveEmbeddingContract, embedTexts } = require("../../services/ai/aiRouter.service");

const IMPORTANCE_WEIGHT = { high: 3, medium: 2, low: 1, none: 0 };
const CATEGORY_WEIGHT = { source: 4, config: 3, documentation: 3, test: 1, other: 0, generated: -2, asset: -5 };
const LEASE_DURATION_MS = 60_000;

/**
 * Atomic byte-budget reservation helper so concurrent workers never exceed
 * MAX_INDEXED_CONTENT_BYTES when fetching files in parallel.
 */
class ByteBudgetManager {
    constructor(maxBytes) {
        this.maxBytes = maxBytes;
        this.reservedBytes = 0;
        this.committedBytes = 0;
    }

    tryReserve(estimatedBytes) {
        const amount = Math.max(0, Number(estimatedBytes) || 0);
        if (this.reservedBytes + amount > this.maxBytes) {
            return false;
        }
        this.reservedBytes += amount;
        return true;
    }

    reconcile(reservedAmount, actualBytes) {
        const res = Math.max(0, Number(reservedAmount) || 0);
        const actual = Math.max(0, Number(actualBytes) || 0);
        this.reservedBytes = Math.max(0, this.reservedBytes - res + actual);
        this.committedBytes += actual;
    }

    release(reservedAmount) {
        const res = Math.max(0, Number(reservedAmount) || 0);
        this.reservedBytes = Math.max(0, this.reservedBytes - res);
    }
}

const isEntryOrCoreFilename = (file) => {
    const name = String(file.name || "").toLowerCase();
    return (
        name === "package.json" ||
        name === "readme.md" ||
        name === "pyproject.toml" ||
        name === "requirements.txt" ||
        name === "go.mod" ||
        name === "cargo.toml" ||
        name === "pom.xml" ||
        name === "dockerfile" ||
        /^(server|app|index|main)\.[a-z0-9]+$/i.test(name) ||
        file.path.startsWith(".github/workflows/")
    );
};

/**
 * Selects files to parse with diversity across top-level directories so a parse cap
 * doesn't starve an entire backend/frontend/service folder.
 */
const selectFilesToParse = (fileDocs) => {
    const candidates = fileDocs.filter((f) => {
        const cap = getParserCapability(f.path, f.extension);
        return (
            cap.supported &&
            f.category !== "asset" &&
            f.category !== "generated" &&
            f.size <= env.MAX_FILE_SIZE_BYTES
        );
    });

    candidates.sort((a, b) => {
        const coreDiff = (isEntryOrCoreFilename(b) ? 1 : 0) - (isEntryOrCoreFilename(a) ? 1 : 0);
        if (coreDiff !== 0) return coreDiff;

        const impDiff = (IMPORTANCE_WEIGHT[b.importance] || 0) - (IMPORTANCE_WEIGHT[a.importance] || 0);
        if (impDiff !== 0) return impDiff;

        const catDiff = (CATEGORY_WEIGHT[b.category] || 0) - (CATEGORY_WEIGHT[a.category] || 0);
        if (catDiff !== 0) return catDiff;

        return a.path.split("/").length - b.path.split("/").length;
    });

    if (candidates.length <= env.MAX_PARSE_FILES) {
        return candidates;
    }

    // Round-robin across top-level folders after ensuring core/high-importance files are kept
    const selected = [];
    const selectedIds = new Set();

    for (const c of candidates) {
        if (selected.length >= Math.floor(env.MAX_PARSE_FILES * 0.4)) break;
        if (isEntryOrCoreFilename(c) || c.importance === "high") {
            selected.push(c);
            selectedIds.add(c._id.toString());
        }
    }

    const buckets = new Map();
    for (const c of candidates) {
        if (selectedIds.has(c._id.toString())) continue;
        const rootDir = c.path.includes("/") ? c.path.split("/")[0] : "(root)";
        if (!buckets.has(rootDir)) buckets.set(rootDir, []);
        buckets.get(rootDir).push(c);
    }

    const bucketArrays = Array.from(buckets.values());
    let idx = 0;
    while (selected.length < env.MAX_PARSE_FILES && bucketArrays.some((arr) => idx < arr.length)) {
        for (const arr of bucketArrays) {
            if (selected.length >= env.MAX_PARSE_FILES) break;
            if (idx < arr.length) {
                selected.push(arr[idx]);
            }
        }
        idx += 1;
    }

    return selected;
};

const runInBatches = async (items, batchSize, workerFn, signal) => {
    const results = [];
    for (let i = 0; i < items.length; i += batchSize) {
        if (signal?.aborted) {
            throw new ApiError(499, signal.reason?.message || "Analysis job cancelled", "JOB_CANCELLED");
        }
        const batch = items.slice(i, i + batchSize);
        const batchResults = await Promise.all(batch.map(workerFn));
        results.push(...batchResults);
    }
    return results;
};

const buildDynamicImportantFiles = (entries, baseImportantFiles) => {
    const byPath = new Map(baseImportantFiles.map((f) => [f.path, f]));
    const additionalNames = new Set([
        "pyproject.toml", "go.mod", "cargo.toml", "pom.xml", "build.gradle",
        "docker-compose.yml", "docker-compose.yaml", "manage.py", "main.py",
        "app.py", "main.go", "main.rs", "app.tsx", "app.ts", "server.ts"
    ]);

    for (const entry of entries) {
        if (entry.type !== "blob" || byPath.has(entry.path)) continue;
        const lowerName = entry.path.split("/").pop().toLowerCase();
        const isRoot = !entry.path.includes("/");
        if (additionalNames.has(lowerName) || entry.path.startsWith(".github/workflows/")) {
            byPath.set(entry.path, {
                name: entry.path.split("/").pop(),
                path: entry.path,
                url: entry.url,
                priority: isRoot ? "high" : "medium",
                reason: "Manifest, entry-point, or deployment configuration"
            });
        }
    }

    const order = { high: 1, medium: 2, low: 3 };
    return Array.from(byPath.values()).sort((a, b) => (order[a.priority] || 3) - (order[b.priority] || 3));
};

const detectMultiManifestTechStack = (baseStack, packageJsonContents, fileList) => {
    const languages = new Set(baseStack.languages || []);
    const frameworks = new Set(baseStack.frameworks || []);
    const libraries = new Set(baseStack.libraries || []);
    const developmentTools = new Set(baseStack.developmentTools || []);

    const extraFrameworkMap = {
        fastify: "Fastify",
        "@nestjs/core": "NestJS",
        koa: "Koa",
        hono: "Hono",
        svelte: "Svelte",
        tailwindcss: "Tailwind CSS",
        react: "React"
    };
    const extraLibMap = {
        zod: "Zod",
        prisma: "Prisma",
        "@prisma/client": "Prisma",
        sequelize: "Sequelize",
        typeorm: "TypeORM",
        "web-tree-sitter": "Tree-sitter",
        "react-router-dom": "React Router",
        "@xyflow/react": "React Flow",
        "express-rate-limit": "express-rate-limit"
    };
    const extraToolMap = {
        vitest: "Vitest",
        mocha: "Mocha",
        nodemon: "Nodemon",
        oxlint: "Oxlint",
        prettier: "Prettier",
        tsup: "tsup"
    };

    for (const content of packageJsonContents) {
        try {
            const pkg = JSON.parse(content);
            for (const dep of Object.keys(pkg.dependencies || {})) {
                if (extraFrameworkMap[dep]) frameworks.add(extraFrameworkMap[dep]);
                if (extraLibMap[dep]) libraries.add(extraLibMap[dep]);
            }
            for (const dep of Object.keys(pkg.devDependencies || {})) {
                if (extraToolMap[dep]) developmentTools.add(extraToolMap[dep]);
                if (extraFrameworkMap[dep]) frameworks.add(extraFrameworkMap[dep]);
                if (dep === "typescript") languages.add("TypeScript");
            }
        } catch {
            // Ignore malformed JSON
        }
    }

    for (const f of fileList) {
        if (f.language) languages.add(f.language);
        const lower = f.name.toLowerCase();
        if (lower === "dockerfile") developmentTools.add("Docker");
        if (f.path.startsWith(".github/workflows/")) developmentTools.add("GitHub Actions");
        if (lower === "requirements.txt" || lower === "pyproject.toml") languages.add("Python");
        if (lower === "go.mod") languages.add("Go");
        if (lower === "cargo.toml") languages.add("Rust");
    }

    return {
        languages: Array.from(languages),
        frameworks: Array.from(frameworks),
        libraries: Array.from(libraries),
        developmentTools: Array.from(developmentTools)
    };
};

const cleanupSnapshotVersion = async (repositoryId, indexVersion) => {
    if (!indexVersion) return;
    await Promise.all([
        RepositoryFile.deleteMany({ repositoryId, indexVersion }),
        CodeSymbol.deleteMany({ repositoryId, indexVersion }),
        CodeRelationship.deleteMany({ repositoryId, indexVersion }),
        CodeChunk.deleteMany({ repositoryId, indexVersion })
    ]);
};

const computeRetainedSnapshotVersions = ({
    activeVersion,
    completedVersions = [],
    retentionCount = env.SNAPSHOT_RETENTION_COUNT
} = {}) => {
    const rawCount = Number(retentionCount);
    const keepCount = Math.max(1, Math.min(20, Number.isFinite(rawCount) ? Math.floor(rawCount) : 2));
    const retained = new Set();

    if (Number.isInteger(activeVersion) && activeVersion >= 1) {
        retained.add(activeVersion);
    }

    const sortedCompleted = Array.from(
        new Set(
            completedVersions
                .map((v) => Number(v))
                .filter((v) => Number.isInteger(v) && v >= 1)
        )
    ).sort((a, b) => b - a);

    for (const version of sortedCompleted) {
        if (retained.size >= keepCount) break;
        retained.add(version);
    }

    return Array.from(retained).sort((a, b) => b - a);
};

const cleanupOtherSnapshotVersions = async (
    repositoryId,
    activeVersion,
    { retentionCount = env.SNAPSHOT_RETENTION_COUNT, previousActiveVersion = null } = {}
) => {
    if (!activeVersion) return [];

    const completedJobs = await AnalysisJob.find({
        repositoryId,
        status: "completed",
        indexVersion: { $gte: 1 }
    })
        .select("indexVersion")
        .lean();

    const completedVersions = completedJobs.map((j) => j.indexVersion);
    if (Number.isInteger(previousActiveVersion) && previousActiveVersion >= 1) {
        completedVersions.push(previousActiveVersion);
    }

    const retainedVersions = computeRetainedSnapshotVersions({
        activeVersion,
        completedVersions,
        retentionCount
    });

    const staleFilter = { repositoryId, indexVersion: { $nin: retainedVersions } };
    await Promise.all([
        RepositoryFile.deleteMany(staleFilter),
        CodeSymbol.deleteMany(staleFilter),
        CodeRelationship.deleteMany(staleFilter),
        CodeChunk.deleteMany(staleFilter)
    ]);

    return retainedVersions;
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

    if (!force && repository.indexingStatus === "completed" && repository.activeIndexVersion) {
        const expectedChunks = Number(repository.indexingReport?.chunksCreated || 0);
        const hasRequiredChunks = expectedChunks > 0
            ? Boolean(
                await CodeChunk.exists({
                    repositoryId: repository._id,
                    indexVersion: repository.activeIndexVersion
                })
            )
            : true;

        if (hasRequiredChunks) {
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
    }

    const job = await AnalysisJob.create({
        repositoryId: repository._id,
        status: "queued",
        progress: 0,
        currentStage: "queued",
        attempts: 0,
        maxAttempts: 2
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

/**
 * Lease-aware startup recovery:
 * - Never invalidates jobs with an unexpired lease held by another live worker.
 * - Requeues eligible abandoned/queued jobs if attempts < maxAttempts.
 * - Restores repository indexingStatus safely if an active index snapshot still exists.
 */
const recoverStalledJobs = async () => {
    try {
        const now = new Date();
        const expiredOrPending = await AnalysisJob.find({
            $or: [
                { status: "queued" },
                {
                    status: "processing",
                    $or: [{ leaseExpiresAt: null }, { leaseExpiresAt: { $lte: now } }]
                }
            ]
        });

        if (expiredOrPending.length === 0) return 0;

        let requeued = 0;
        let failed = 0;

        for (const job of expiredOrPending) {
            const canRetry = job.attempts < (job.maxAttempts || 2);
            if (canRetry) {
                await AnalysisJob.updateOne(
                    { _id: job._id },
                    {
                        $set: {
                            status: "queued",
                            currentStage: "requeued_after_restart",
                            workerId: null,
                            leaseExpiresAt: null
                        }
                    }
                );
                if (jobQueue.processor) {
                    jobQueue.enqueue({
                        jobId: job._id.toString(),
                        repositoryId: job.repositoryId.toString()
                    });
                }
                requeued += 1;
            } else {
                await AnalysisJob.updateOne(
                    { _id: job._id },
                    {
                        $set: {
                            status: "failed",
                            currentStage: "interrupted",
                            completedAt: now,
                            error: {
                                message: "Analysis job lease expired across server restarts after maximum retry attempts.",
                                code: "JOB_LEASE_EXPIRED",
                                category: "worker_interrupted"
                            }
                        }
                    }
                );
                const repo = await Repository.findById(job.repositoryId).select("activeIndexVersion").lean();
                await Repository.updateOne(
                    { _id: job.repositoryId },
                    { $set: { indexingStatus: repo?.activeIndexVersion ? "completed" : "failed" } }
                );
                failed += 1;
            }
        }

        logger.warn(`Recovered ${expiredOrPending.length} analysis job(s): ${requeued} requeued, ${failed} marked failed`);
        return expiredOrPending.length;
    } catch (err) {
        logger.warn("Failed to recover stalled analysis jobs", { message: err?.message });
        return 0;
    }
};

const runAnalysisJob = async ({ jobId, repositoryId }, context = {}) => {
    const signal = context.signal;
    const workerId = context.workerId || jobQueue.workerId;

    const job = await AnalysisJob.findById(jobId);
    const repository = await Repository.findById(repositoryId);

    if (!job || !repository) {
        return;
    }

    const previousActiveVersion = repository.activeIndexVersion || null;
    const nextVersion = (previousActiveVersion || 0) + 1;
    let heartbeatTimer = null;

    const renewLease = async () => {
        const now = new Date();
        await AnalysisJob.updateOne(
            { _id: job._id, status: "processing" },
            {
                $set: {
                    workerId,
                    heartbeatAt: now,
                    leaseExpiresAt: new Date(now.getTime() + LEASE_DURATION_MS)
                }
            }
        ).catch(() => {});
    };

    try {
        const now = new Date();
        job.status = "processing";
        job.indexVersion = nextVersion;
        job.workerId = workerId;
        job.startedAt = job.startedAt || now;
        job.heartbeatAt = now;
        job.leaseExpiresAt = new Date(now.getTime() + LEASE_DURATION_MS);
        job.attempts = (job.attempts || 0) + 1;
        job.progress = 10;
        job.currentStage = "fetching_metadata";
        await job.save();

        // Keep repository status reflective only when no working snapshot exists yet,
        // or set processing (rollback restores "completed" if previousActiveVersion exists).
        repository.indexingStatus = "processing";
        await repository.save();

        heartbeatTimer = setInterval(() => {
            renewLease();
        }, 15_000);

        const repoDetails = await fetchRepositoryDetails(repository.owner, repository.name, { signal });
        if (repoDetails.size && repoDetails.size > env.MAX_REPO_SIZE_KB) {
            throw new ApiError(
                422,
                `Repository size (${Math.round(repoDetails.size / 1024)} MB) exceeds configured limit (${Math.round(env.MAX_REPO_SIZE_KB / 1024)} MB).`,
                "REPO_SIZE_LIMIT_EXCEEDED"
            );
        }

        const branch = repoDetails.default_branch || repository.defaultBranch || "main";
        const [commitSha, treeData] = await Promise.all([
            fetchBranchCommitSha(repository.owner, repository.name, branch, { signal }),
            fetchRepositoryTree(repository.owner, repository.name, branch, { signal })
        ]);

        const rawEntries = Array.isArray(treeData.tree) ? treeData.tree : [];
        const entries = rawEntries.slice(0, env.MAX_REPO_FILES);
        const repoFilesTruncatedByCap = rawEntries.length > env.MAX_REPO_FILES;

        job.progress = 25;
        job.currentStage = "analyzing_structure";
        job.commitSha = commitSha || treeData.sha || null;
        await job.save();

        const structureStats = analyzeRepositoryStructure(entries);
        const baseImportantFiles = analyzeImportantFiles(entries);
        const importantFiles = buildDynamicImportantFiles(entries, baseImportantFiles);

        const importanceByPath = new Map(importantFiles.map((f) => [f.path, f.priority]));
        const blobEntries = entries.filter((entry) => entry.type === "blob");
        const totalBytesDiscovered = blobEntries.reduce((sum, e) => sum + (Number(e.size) || 0), 0);

        // Load prior active snapshot metadata for incremental reuse (without deleting active index!)
        const previousFilesByPath = new Map();
        if (previousActiveVersion) {
            const prevFiles = await RepositoryFile.find({
                repositoryId: repository._id,
                indexVersion: previousActiveVersion,
                parseStatus: "parsed"
            })
                .select("+indexedContent path contentHash")
                .lean();
            for (const pf of prevFiles) {
                if (pf.contentHash && typeof pf.indexedContent === "string" && pf.indexedContent.length > 0) {
                    previousFilesByPath.set(pf.path, pf.indexedContent);
                }
            }
        }

        // Clean any leftover aborted snapshot with nextVersion before building
        await cleanupSnapshotVersion(repository._id, nextVersion);

        const repoHasCpp = blobEntries.some((e) => /\.(cpp|cc|cxx|hpp|hh)$/i.test(e.path));

        const filePayloads = blobEntries.map((entry) => {
            const info = classifyFile(entry.path, { repoHasCpp });
            const cap = getParserCapability(entry.path, info.extension);
            const size = entry.size || 0;
            let parseStatus = "unsupported";
            let skipReason = null;

            if (info.category === "asset" || info.category === "generated") {
                parseStatus = "skipped";
                skipReason = `category_${info.category}`;
            } else if (cap.supported) {
                if (size > env.MAX_FILE_SIZE_BYTES) {
                    parseStatus = "skipped";
                    skipReason = "file_size_limit_exceeded";
                } else {
                    parseStatus = "pending";
                }
            } else {
                skipReason = "no_registered_parser";
            }

            return {
                repositoryId: repository._id,
                indexVersion: nextVersion,
                path: entry.path,
                name: info.name,
                extension: info.extension,
                language: info.language,
                languageAmbiguous: Boolean(info.languageAmbiguous),
                languageResolutionReason: info.languageResolutionReason || null,
                category: info.category,
                size,
                contentHash: entry.sha || null,
                importance: importanceByPath.get(entry.path) || "none",
                parseStatus,
                skipReason,
                parserCapability: cap.method,
                commitSha: commitSha || treeData.sha || null
            };
        });

        const insertedFiles = filePayloads.length > 0
            ? await RepositoryFile.insertMany(filePayloads, { ordered: false })
            : [];

        const fileByPath = new Map(insertedFiles.map((f) => [f.path, f]));
        const selectedToParse = selectFilesToParse(insertedFiles);
        const selectedIds = new Set(selectedToParse.map((f) => f._id.toString()));

        const capSkippedIds = insertedFiles
            .filter((f) => f.parseStatus === "pending" && !selectedIds.has(f._id.toString()))
            .map((f) => f._id);

        if (capSkippedIds.length > 0) {
            await RepositoryFile.updateMany(
                { _id: { $in: capSkippedIds } },
                { $set: { parseStatus: "skipped", skipReason: "max_parse_files_cap_reached" } }
            );
        }

        job.progress = 40;
        job.currentStage = "parsing_and_chunking_files";
        job.stats.filesDiscovered = insertedFiles.length;
        job.stats.filesSelected = selectedToParse.length;
        job.stats.totalBytesDiscovered = totalBytesDiscovered;
        await job.save();

        const budget = new ByteBudgetManager(env.MAX_INDEXED_CONTENT_BYTES);
        const embeddingContract = getActiveEmbeddingContract();
        const useRemoteEmbeddings = embeddingContract.provider !== "local-hash";

        const extractedPerFile = [];
        const fileContentsByPath = new Map();
        const packageJsonContents = [];
        const chunkPayloads = [];
        let parsedCount = 0;
        let failedCount = 0;
        let reusedUnchangedFiles = 0;
        let chunksOmittedTotal = 0;
        let totalLinesIndexed = 0;
        const refToFetch = commitSha || branch;

        await runInBatches(
            selectedToParse,
            5,
            async (fileDoc) => {
                if (signal?.aborted) {
                    throw new ApiError(499, "Analysis cancelled", "JOB_CANCELLED");
                }

                const estimatedBytes = Math.max(256, Number(fileDoc.size) || 2048);
                if (!budget.tryReserve(estimatedBytes)) {
                    await RepositoryFile.updateOne(
                        { _id: fileDoc._id },
                        { $set: { parseStatus: "skipped", skipReason: "total_indexed_content_budget_exceeded" } }
                    );
                    return;
                }

                let reserved = estimatedBytes;
                try {
                    let content;
                    const cachedSameHash = fileDoc.contentHash
                        ? previousFilesByPath.get(fileDoc.path)
                        : null;

                    if (typeof cachedSameHash === "string") {
                        content = cachedSameHash;
                        reusedUnchangedFiles += 1;
                    } else {
                        content = await fetchRepositoryFileContent(
                            repository.owner,
                            repository.name,
                            fileDoc.path,
                            refToFetch,
                            { signal }
                        );
                    }

                    const actualBytes = Buffer.byteLength(content, "utf8");
                    budget.reconcile(reserved, actualBytes);
                    reserved = 0;

                    fileContentsByPath.set(fileDoc.path, content);

                    if (fileDoc.name.toLowerCase() === "package.json") {
                        packageJsonContents.push(content);
                    }

                    const extracted = await parseAndExtract(content, fileDoc.path, fileDoc.extension, {
                        resolvedLanguage: fileDoc.language,
                        repoHasCpp
                    });

                    const lineCount = content ? content.split(/\r?\n/).length : 0;

                    const chunkReport = chunkSourceFileWithReport({
                        filePath: fileDoc.path,
                        language: extracted?.languageName || fileDoc.language,
                        content,
                        symbols: extracted?.symbols || [],
                        contentHash: fileDoc.contentHash,
                        commitSha: commitSha || treeData.sha || null,
                        indexVersion: nextVersion,
                        skipEmbedding: useRemoteEmbeddings
                    });

                    chunksOmittedTotal += chunkReport.chunksOmitted;
                    totalLinesIndexed += chunkReport.linesIndexed;

                    for (const chunk of chunkReport.chunks) {
                        chunkPayloads.push({
                            ...chunk,
                            repositoryId: repository._id,
                            fileId: fileDoc._id
                        });
                    }

                    const fileSummary = extracted?.symbols?.length
                        ? `${fileDoc.language || fileDoc.category} file defining ${extracted.symbols.slice(0, 5).map((s) => s.name).join(", ")}`
                        : `${fileDoc.category} file (${lineCount} lines)`;

                    const cacheContent = actualBytes <= 65000 ? content : null;
                    const chunkCoverage = chunkReport.chunks.length === 0
                        ? "none"
                        : chunkReport.partialCoverage
                            ? "partial"
                            : "full";

                    if (extracted) {
                        extractedPerFile.push({ fileDoc, extracted });
                        parsedCount += 1;
                        await RepositoryFile.updateOne(
                            { _id: fileDoc._id },
                            {
                                $set: {
                                    parseStatus: "parsed",
                                    skipReason: null,
                                    language: extracted.languageName || fileDoc.language,
                                    parserCapability: extracted.parseMethod || "ast",
                                    lineCount,
                                    chunksCount: chunkReport.chunks.length,
                                    chunksOmitted: chunkReport.chunksOmitted,
                                    chunkCoverage,
                                    summary: fileSummary,
                                    indexedContent: cacheContent
                                }
                            }
                        );
                    } else {
                        await RepositoryFile.updateOne(
                            { _id: fileDoc._id },
                            {
                                $set: {
                                    parseStatus: "unsupported",
                                    lineCount,
                                    chunksCount: chunkReport.chunks.length,
                                    chunksOmitted: chunkReport.chunksOmitted,
                                    chunkCoverage,
                                    summary: fileSummary,
                                    indexedContent: cacheContent
                                }
                            }
                        );
                    }
                } catch (err) {
                    if (reserved > 0) budget.release(reserved);
                    if (
                        err instanceof ApiError &&
                        (err.code === "JOB_CANCELLED" ||
                            err.code === "GITHUB_RATE_LIMIT" ||
                            err.code === "GITHUB_AUTH_ERROR")
                    ) {
                        throw err;
                    }
                    failedCount += 1;
                    await RepositoryFile.updateOne(
                        { _id: fileDoc._id },
                        { $set: { parseStatus: "failed", parseError: err.message } }
                    );
                }
            },
            signal
        );

        // If external embedding provider is active, embed all chunks using the unified contract
        let finalEmbeddingMeta = {
            provider: embeddingContract.provider,
            model: embeddingContract.model,
            dimension: embeddingContract.dimension,
            version: embeddingContract.version,
            updatedAt: new Date()
        };

        if (useRemoteEmbeddings && chunkPayloads.length > 0) {
            job.progress = 65;
            job.currentStage = "generating_embeddings";
            await job.save();

            let totalDocEmbedLatencyMs = 0;
            for (let i = 0; i < chunkPayloads.length; i += 32) {
                const slice = chunkPayloads.slice(i, i + 32);
                const inputs = slice.map((c) => `${c.filePath}\n${c.summary}\n${c.importsHeader}\n${c.content}`);
                const res = await embedTexts(inputs, { taskType: "RETRIEVAL_DOCUMENT", signal });
                totalDocEmbedLatencyMs += Number(res.latencyMs || 0);
                for (let j = 0; j < slice.length; j++) {
                    const vec = res.embeddings[j];
                    slice[j].embedding = vec;
                    slice[j].embeddingProvider = res.provider;
                    slice[j].embeddingModel = res.model;
                    slice[j].embeddingDimension = Array.isArray(vec) ? vec.length : 0;
                    slice[j].embeddingVersion = res.version;
                    slice[j].embeddingTaskType = res.taskType || "RETRIEVAL_DOCUMENT";
                }
                finalEmbeddingMeta = {
                    provider: res.provider,
                    model: res.model,
                    dimension: res.dimension,
                    version: res.version,
                    taskType: res.taskType || "RETRIEVAL_DOCUMENT",
                    latencyMs: totalDocEmbedLatencyMs,
                    fallbackUsed: res.fallbackUsed,
                    fallbackReason: res.fallbackReason,
                    updatedAt: new Date()
                };
            }
        }

        job.progress = 72;
        job.currentStage = "indexing_chunks_and_symbols";
        await job.save();

        if (chunkPayloads.length > 0) {
            for (let i = 0; i < chunkPayloads.length; i += 250) {
                await CodeChunk.insertMany(chunkPayloads.slice(i, i + 250), { ordered: false });
            }
        }

        const symbolPayloads = [];
        const symbolsByFilePath = new Map();
        for (const { fileDoc, extracted } of extractedPerFile) {
            symbolsByFilePath.set(fileDoc.path, extracted.symbols);
            for (const sym of extracted.symbols) {
                symbolPayloads.push({
                    repositoryId: repository._id,
                    indexVersion: nextVersion,
                    fileId: fileDoc._id,
                    filePath: fileDoc.path,
                    name: sym.name,
                    type: sym.type,
                    language: sym.language,
                    signature: sym.signature,
                    parentSymbol: sym.parentSymbol || null,
                    visibility: sym.visibility || "unknown",
                    docComment: sym.docComment || "",
                    startLine: sym.startLine,
                    endLine: sym.endLine,
                    exported: Boolean(sym.exported),
                    parseMethod: sym.parseMethod || "ast",
                    confidence: sym.confidence || 0.9,
                    commitSha: commitSha || treeData.sha || null
                });
            }
        }

        const insertedSymbols = symbolPayloads.length > 0
            ? await CodeSymbol.insertMany(symbolPayloads, { ordered: false })
            : [];

        job.progress = 85;
        job.currentStage = "building_relationships";
        await job.save();

        const symbolByFileAndName = new Map();
        const exportedClassByName = new Map();
        const symbolsByBareName = new Map();

        for (const sym of insertedSymbols) {
            symbolByFileAndName.set(`${sym.fileId.toString()}:${sym.name}`, sym);
            if (sym.type === "class" && sym.exported) {
                exportedClassByName.set(sym.name, sym);
            }
            const bare = sym.name.split(".").pop();
            if (!symbolsByBareName.has(bare)) symbolsByBareName.set(bare, []);
            symbolsByBareName.get(bare).push(sym);
        }

        const relationshipPayloads = [];
        const seenRelKeys = new Set();

        for (const { fileDoc, extracted } of extractedPerFile) {
            const importedTargetIds = new Set();

            for (const imp of extracted.imports || []) {
                const resolved = resolveImportSpecifier(fileDoc.path, imp.specifier, fileByPath);
                const targetFile = resolved.targetFile;
                if (targetFile) importedTargetIds.add(targetFile._id.toString());

                const relKey = `imports:${fileDoc._id}:${targetFile ? targetFile._id : imp.specifier}`;
                if (seenRelKeys.has(relKey)) continue;
                seenRelKeys.add(relKey);

                relationshipPayloads.push({
                    repositoryId: repository._id,
                    indexVersion: nextVersion,
                    sourceFileId: fileDoc._id,
                    targetFileId: targetFile ? targetFile._id : null,
                    sourceFilePath: fileDoc.path,
                    targetFilePath: targetFile ? targetFile.path : null,
                    targetModule: imp.specifier,
                    isExternal: resolved.isExternal,
                    relationshipType: "imports",
                    confidence: targetFile || resolved.isExternal ? 1.0 : 0.7,
                    evidence: `${imp.kind} at line ${imp.line}`,
                    line: imp.line,
                    commitSha: commitSha || treeData.sha || null
                });
            }

            for (const her of extracted.heritage || []) {
                const sourceSymbol = symbolByFileAndName.get(`${fileDoc._id.toString()}:${her.className}`);
                const localTarget = symbolByFileAndName.get(`${fileDoc._id.toString()}:${her.baseName}`);
                const repoTarget = localTarget || exportedClassByName.get(her.baseName) || null;
                const relType = her.kind === "implements" ? "implements" : "extends";

                relationshipPayloads.push({
                    repositoryId: repository._id,
                    indexVersion: nextVersion,
                    sourceFileId: fileDoc._id,
                    targetFileId: repoTarget ? repoTarget.fileId : null,
                    sourceFilePath: fileDoc.path,
                    targetFilePath: repoTarget ? repoTarget.filePath : null,
                    targetModule: her.baseName,
                    isExternal: !repoTarget,
                    sourceSymbolId: sourceSymbol ? sourceSymbol._id : null,
                    targetSymbolId: repoTarget ? repoTarget._id : null,
                    relationshipType: relType,
                    confidence: repoTarget ? 0.95 : 0.75,
                    evidence: `AST ${relType} declaration at line ${her.line}`,
                    line: her.line,
                    commitSha: commitSha || treeData.sha || null
                });
            }

            for (const call of extracted.calls || []) {
                const candidates = symbolsByBareName.get(call.bareCallee) || [];
                const resolvedTarget =
                    candidates.find((s) => s.fileId.toString() === fileDoc._id.toString()) ||
                    candidates.find((s) => importedTargetIds.has(s.fileId.toString()) && s.exported);

                if (!resolvedTarget) continue;

                const callKey = `calls:${fileDoc._id}:${resolvedTarget._id}:${call.bareCallee}`;
                if (seenRelKeys.has(callKey)) continue;
                seenRelKeys.add(callKey);

                const callerSymbol = call.caller
                    ? symbolByFileAndName.get(`${fileDoc._id.toString()}:${call.caller}`)
                    : null;

                relationshipPayloads.push({
                    repositoryId: repository._id,
                    indexVersion: nextVersion,
                    sourceFileId: fileDoc._id,
                    targetFileId: resolvedTarget.fileId,
                    sourceFilePath: fileDoc.path,
                    targetFilePath: resolvedTarget.filePath,
                    targetModule: resolvedTarget.name,
                    isExternal: false,
                    sourceSymbolId: callerSymbol ? callerSymbol._id : null,
                    targetSymbolId: resolvedTarget._id,
                    relationshipType: "calls",
                    confidence: resolvedTarget.fileId.toString() === fileDoc._id.toString() ? 0.9 : 0.85,
                    evidence: `Call to ${call.callee} at line ${call.line}`,
                    line: call.line,
                    commitSha: commitSha || treeData.sha || null
                });
            }

            // Persist statically extracted route mounts (Express router/app methods)
            for (const route of extracted.routes || []) {
                const rawHandler = String(route.target || "").trim();
                const isInline = /^(?:async\s*)?(?:function\b|\()/.test(rawHandler);
                const handlerBare = rawHandler.includes(".") ? rawHandler.split(".").pop() : rawHandler;
                const candidates = !isInline && handlerBare ? (symbolsByBareName.get(handlerBare) || []) : [];
                const resolvedHandler =
                    candidates.find((s) => importedTargetIds.has(s.fileId.toString()) && s.exported) ||
                    candidates.find((s) => s.fileId.toString() === fileDoc._id.toString()) ||
                    null;

                const mountKey = `mounts_route:${fileDoc._id}:${route.method}:${route.path}:${rawHandler}:${route.line}`;
                if (seenRelKeys.has(mountKey)) continue;
                seenRelKeys.add(mountKey);

                relationshipPayloads.push({
                    repositoryId: repository._id,
                    indexVersion: nextVersion,
                    sourceFileId: fileDoc._id,
                    targetFileId: resolvedHandler ? resolvedHandler.fileId : null,
                    sourceFilePath: fileDoc.path,
                    targetFilePath: resolvedHandler ? resolvedHandler.filePath : null,
                    targetModule: `${route.method} ${route.path}${rawHandler ? ` -> ${rawHandler}` : ""}`.slice(0, 200),
                    isExternal: false,
                    sourceSymbolId: null,
                    targetSymbolId: resolvedHandler ? resolvedHandler._id : null,
                    relationshipType: "mounts_route",
                    confidence: resolvedHandler ? 0.9 : 0.6,
                    evidence: `${route.method} ${route.path} -> ${rawHandler || "handler"} at line ${route.line}`,
                    line: route.line,
                    commitSha: commitSha || treeData.sha || null
                });
            }
        }

        const insertedRelationships = relationshipPayloads.length > 0
            ? await CodeRelationship.insertMany(relationshipPayloads, { ordered: false })
            : [];

        const detectedEntryPoints = detectEntryPoints({
            files: insertedFiles,
            fileContentsByPath,
            symbolsByFilePath
        });

        for (const ep of detectedEntryPoints) {
            const epFile = fileByPath.get(ep.path);
            if (epFile) {
                await RepositoryFile.updateOne(
                    { _id: epFile._id },
                    {
                        $set: {
                            isEntryPoint: true,
                            entryPointKind: ep.kind,
                            entryPointEvidence: ep.evidence
                        }
                    }
                );
            }
        }

        const freshFiles = await RepositoryFile.find({
            repositoryId: repository._id,
            indexVersion: nextVersion
        }).lean();

        const archSummary = buildArchitectureSummary({
            files: freshFiles,
            symbols: insertedSymbols,
            relationships: insertedRelationships,
            detectedEntryPoints
        });

        let baseStack = { languages: [], frameworks: [], libraries: [], developmentTools: [] };
        if (packageJsonContents.length > 0) {
            try {
                baseStack = analyzeTechnologyStack(packageJsonContents[0]);
            } catch {
                // Ignore malformed root package.json
            }
        }
        const technologyStack = detectMultiManifestTechStack(baseStack, packageJsonContents, freshFiles);

        const skippedFiles = freshFiles.filter((f) => f.parseStatus === "skipped");
        const unsupportedFiles = freshFiles.filter((f) => f.parseStatus === "unsupported");
        const excludedByLimit = skippedFiles.filter((f) =>
            f.skipReason === "max_parse_files_cap_reached" || f.skipReason === "total_indexed_content_budget_exceeded"
        ).length + Math.max(0, rawEntries.length - entries.length);

        const skippedReasonCounts = {};
        for (const sf of skippedFiles) {
            const reason = sf.skipReason || "skipped";
            skippedReasonCounts[reason] = (skippedReasonCounts[reason] || 0) + 1;
        }
        if (repoFilesTruncatedByCap) {
            skippedReasonCounts.max_repo_files_cap_reached = rawEntries.length - entries.length;
        }

        const indexingReport = {
            indexVersion: nextVersion,
            filesDiscovered: freshFiles.length,
            filesSelected: selectedToParse.length,
            filesParsed: parsedCount,
            filesFailed: failedCount,
            filesSkipped: skippedFiles.length,
            filesUnsupported: unsupportedFiles.length,
            filesExcludedByLimit: excludedByLimit,
            reusedUnchangedFiles,
            totalBytesDiscovered,
            totalIndexedBytes: budget.committedBytes,
            chunksCreated: chunkPayloads.length,
            chunksOmitted: chunksOmittedTotal,
            totalLinesIndexed,
            skippedReasons: skippedReasonCounts,
            languageCapabilities: getLanguageCapabilityMatrix(),
            treeTruncated: Boolean(treeData.truncated || repoFilesTruncatedByCap),
            limitsApplied: {
                maxRepoFiles: env.MAX_REPO_FILES,
                maxParseFiles: env.MAX_PARSE_FILES,
                maxFileSizeBytes: env.MAX_FILE_SIZE_BYTES,
                maxIndexedContentBytes: env.MAX_INDEXED_CONTENT_BYTES,
                maxChunksPerFile: env.MAX_CHUNKS_PER_FILE
            }
        };

        // Snapshot integrity check before pointer swap
        if (blobEntries.length > 0 && freshFiles.length === 0) {
            throw new Error("Snapshot validation failed: no files persisted for non-empty tree");
        }

        // Atomic pointer activation on Repository document
        repository.description = repoDetails.description || "";
        repository.defaultBranch = branch;
        repository.primaryLanguage = repoDetails.language || null;
        repository.stars = repoDetails.stargazers_count ?? 0;
        repository.repoSizeKb = repoDetails.size ?? 0;
        repository.totalFiles = structureStats.totalFiles;
        repository.totalFolders = structureStats.totalFolders;
        repository.repositoryType = structureStats.repositoryType;
        repository.languages = structureStats.languages;
        repository.importantFiles = importantFiles;
        repository.entryPoints = detectedEntryPoints;
        repository.technologyStack = technologyStack;
        repository.architectureSummary = archSummary.architectureSummary;
        repository.indexingReport = indexingReport;
        repository.embeddingMetadata = finalEmbeddingMeta;
        repository.activeIndexVersion = nextVersion;
        repository.summary = `${repository.fullName} (${repository.repositoryType}) — ${freshFiles.length} files discovered, ${parsedCount} parsed into ${chunkPayloads.length} code chunks and ${insertedSymbols.length} symbols (index v${nextVersion}).`;
        repository.treeTruncated = Boolean(treeData.truncated || repoFilesTruncatedByCap);
        repository.indexingStatus = "completed";
        repository.indexedCommitSha = commitSha || treeData.sha || null;
        repository.lastIndexedAt = new Date();
        await repository.save();

        // Clean up superseded snapshot records ONLY AFTER successful activation,
        // preserving the active snapshot and up to SNAPSHOT_RETENTION_COUNT completed versions.
        await cleanupOtherSnapshotVersions(repository._id, nextVersion, {
            previousActiveVersion,
            retentionCount: env.SNAPSHOT_RETENTION_COUNT
        });

        job.status = "completed";
        job.progress = 100;
        job.currentStage = "completed";
        job.completedAt = new Date();
        job.leaseExpiresAt = null;
        job.stats = {
            filesDiscovered: freshFiles.length,
            filesSelected: selectedToParse.length,
            filesParsed: parsedCount,
            filesFailed: failedCount,
            filesSkipped: skippedFiles.length,
            filesUnsupported: unsupportedFiles.length,
            filesExcludedByLimit: excludedByLimit,
            reusedUnchangedFiles,
            symbolsExtracted: insertedSymbols.length,
            relationshipsExtracted: insertedRelationships.length,
            chunksCreated: chunkPayloads.length,
            chunksOmitted: chunksOmittedTotal,
            totalBytesDiscovered,
            indexedContentBytes: budget.committedBytes,
            totalLinesIndexed
        };
        await job.save();
    } catch (error) {
        const isCancelled = error?.code === "JOB_CANCELLED" || signal?.aborted;
        logger.error("Repository analysis job failed", {
            jobId,
            repositoryId,
            nextVersion,
            cancelled: isCancelled,
            message: error?.message
        });

        // Clean up ONLY the failed candidate snapshot so previousActiveVersion remains intact!
        await cleanupSnapshotVersion(repository._id, nextVersion).catch(() => {});

        await Promise.all([
            AnalysisJob.updateOne(
                { _id: job._id },
                {
                    $set: {
                        status: isCancelled ? "cancelled" : "failed",
                        currentStage: isCancelled ? "cancelled" : "failed",
                        completedAt: new Date(),
                        leaseExpiresAt: null,
                        error: {
                            message: error?.message || "Analysis job failed",
                            code: error?.code || "ANALYSIS_FAILED",
                            category: isCancelled ? "cancelled" : "execution_error"
                        }
                    }
                }
            ),
            Repository.updateOne(
                { _id: repository._id },
                {
                    $set: {
                        indexingStatus: previousActiveVersion ? "completed" : "failed"
                    }
                }
            )
        ]);
    } finally {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
    }
};

jobQueue.registerProcessor(runAnalysisJob);

module.exports = {
    ByteBudgetManager,
    enqueueAnalysis,
    getAnalysisJob,
    runAnalysisJob,
    recoverStalledJobs,
    selectFilesToParse,
    cleanupSnapshotVersion,
    computeRetainedSnapshotVersions,
    cleanupOtherSnapshotVersions
};
