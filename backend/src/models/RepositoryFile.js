const mongoose = require("mongoose");

const repositoryFileSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true
        },
        indexVersion: {
            type: Number,
            default: 1
        },
        path: {
            type: String,
            required: true,
            trim: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        extension: {
            type: String,
            default: ""
        },
        language: {
            type: String,
            default: null
        },
        languageAmbiguous: {
            type: Boolean,
            default: false
        },
        languageResolutionReason: {
            type: String,
            default: null
        },
        category: {
            type: String,
            enum: ["source", "config", "documentation", "test", "asset", "generated", "other"],
            default: "other"
        },
        size: {
            type: Number,
            default: 0,
            min: 0
        },
        lineCount: {
            type: Number,
            default: 0,
            min: 0
        },
        encoding: {
            type: String,
            default: "utf8"
        },
        contentHash: {
            type: String,
            default: null
        },
        importance: {
            type: String,
            enum: ["high", "medium", "low", "none"],
            default: "none"
        },
        parseStatus: {
            type: String,
            enum: ["pending", "parsed", "skipped", "unsupported", "failed"],
            default: "pending"
        },
        parseError: {
            type: String,
            default: null
        },
        skipReason: {
            type: String,
            default: null
        },
        parserCapability: {
            type: String,
            enum: ["ast", "fallback", "none"],
            default: "none"
        },
        chunksCount: {
            type: Number,
            default: 0,
            min: 0
        },
        chunksOmitted: {
            type: Number,
            default: 0,
            min: 0
        },
        chunkCoverage: {
            type: String,
            enum: ["full", "partial", "none"],
            default: "none"
        },
        summary: {
            type: String,
            default: ""
        },
        isEntryPoint: {
            type: Boolean,
            default: false
        },
        entryPointKind: {
            type: String,
            default: null
        },
        entryPointEvidence: {
            type: String,
            default: null
        },
        indexedContent: {
            type: String,
            default: null,
            select: false
        },
        commitSha: {
            type: String,
            default: null
        }
    },
    {
        timestamps: true,
        collection: "repository_files"
    }
);

repositoryFileSchema.index({ repositoryId: 1, indexVersion: 1, path: 1 }, { unique: true });
repositoryFileSchema.index({ repositoryId: 1, indexVersion: 1, category: 1 });
repositoryFileSchema.index({ repositoryId: 1, indexVersion: 1, importance: 1 });
repositoryFileSchema.index({ repositoryId: 1, indexVersion: 1, parseStatus: 1 });

module.exports = mongoose.model("RepositoryFile", repositoryFileSchema);
