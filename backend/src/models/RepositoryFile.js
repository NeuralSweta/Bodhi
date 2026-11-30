const mongoose = require("mongoose");

const repositoryFileSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true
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
        category: {
            type: String,
            enum: ["source", "config", "documentation", "test", "asset", "other"],
            default: "other"
        },
        size: {
            type: Number,
            default: 0,
            min: 0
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

repositoryFileSchema.index({ repositoryId: 1, path: 1 }, { unique: true });
repositoryFileSchema.index({ repositoryId: 1, category: 1 });
repositoryFileSchema.index({ repositoryId: 1, importance: 1 });

module.exports = mongoose.model("RepositoryFile", repositoryFileSchema);
