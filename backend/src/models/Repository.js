const mongoose = require("mongoose");

const importantFileSchema = new mongoose.Schema(
    {
        name: { type: String, required: true },
        path: { type: String, required: true },
        priority: { type: String, enum: ["high", "medium", "low"], default: "medium" },
        url: { type: String }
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
        technologyStack: {
            type: technologyStackSchema,
            default: () => ({})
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
