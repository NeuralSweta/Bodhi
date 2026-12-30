const mongoose = require("mongoose");

const importantFileSchema = new mongoose.Schema(
    {
        name: { type: String, required: true },
        path: { type: String, required: true },
        priority: { type: String, enum: ["high", "medium", "low"], default: "medium" },
        reason: { type: String, default: "" },
        url: { type: String }
    },
    { _id: false }
);

const entryPointSchema = new mongoose.Schema(
    {
        path: { type: String, required: true },
        name: { type: String, required: true },
        kind: {
            type: String,
            enum: ["package_entry", "runtime_startup", "cli_entry", "web_server", "test_entry", "build_entry", "container_entry", "ci_workflow", "serverless_entry"],
            default: "runtime_startup"
        },
        role: {
            type: String,
            enum: ["main_runtime", "auxiliary", "test", "build", "legacy", "example"],
            default: "main_runtime"
        },
        language: { type: String, default: null },
        evidence: { type: String, default: "" },
        detectionReason: { type: String, default: "" },
        confidence: { type: Number, default: 0.8, min: 0, max: 1 },
        line: { type: Number, default: null }
    },
    { _id: false }
);

const technologyStackSchema = new mongoose.Schema(
    {
        languages: { type: [String], default: [] },
        frameworks: { type: [String], default: [] },
        libraries: { type: [String], default: [] },
        developmentTools: { type: [String], default: [] }
    },
    { _id: false }
);

const repositorySchema = new mongoose.Schema(
    {
        owner: { type: String, required: true, trim: true },
        name: { type: String, required: true, trim: true },
        fullName: { type: String, required: true, trim: true },
        githubRepoId: { type: Number, required: true, unique: true },
        repoUrl: { type: String, required: true, trim: true },
        description: { type: String, default: "" },
        defaultBranch: { type: String, required: true, default: "main" },
        primaryLanguage: { type: String, default: null },
        stars: { type: Number, default: 0, min: 0 },
        repoSizeKb: { type: Number, default: 0, min: 0 },
        totalFiles: { type: Number, default: 0, min: 0 },
        totalFolders: { type: Number, default: 0, min: 0 },
        repositoryType: {
            type: String,
            enum: ["single-application", "monorepo", "separate-frontend-backend", "unknown"],
            default: "unknown"
        },
        languages: {
            type: Map,
            of: Number,
            default: {}
        },
        importantFiles: {
            type: [importantFileSchema],
            default: []
        },
        entryPoints: {
            type: [entryPointSchema],
            default: []
        },
        technologyStack: {
            type: technologyStackSchema,
            default: () => ({})
        },
        architectureSummary: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        indexingReport: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        embeddingMetadata: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        activeIndexVersion: {
            type: Number,
            default: null
        },
        summary: {
            type: String,
            default: ""
        },
        treeTruncated: { type: Boolean, default: false },
        indexingStatus: {
            type: String,
            enum: ["pending", "queued", "processing", "completed", "failed"],
            default: "pending",
            index: true
        },
        indexedCommitSha: { type: String, default: null },
        lastIndexedAt: { type: Date, default: null }
    },
    {
        timestamps: true,
        collection: "repositories"
    }
);

repositorySchema.index({ owner: 1, name: 1 }, { unique: true });

module.exports = mongoose.model("Repository", repositorySchema);
