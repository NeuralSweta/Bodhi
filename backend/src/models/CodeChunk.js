const mongoose = require("mongoose");

const codeChunkSchema = new mongoose.Schema(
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
        fileId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "RepositoryFile",
            required: true
        },
        filePath: {
            type: String,
            required: true,
            trim: true
        },
        language: {
            type: String,
            default: null
        },
        chunkIndex: {
            type: Number,
            required: true,
            min: 0
        },
        chunkHash: {
            type: String,
            required: true
        },
        contentHash: {
            type: String,
            default: null
        },
        startLine: {
            type: Number,
            required: true,
            min: 1
        },
        endLine: {
            type: Number,
            required: true,
            min: 1
        },
        symbolName: {
            type: String,
            default: null
        },
        symbolType: {
            type: String,
            default: null
        },
        parentSymbol: {
            type: String,
            default: null
        },
        importsHeader: {
            type: String,
            default: ""
        },
        content: {
            type: String,
            required: true
        },
        summary: {
            type: String,
            default: ""
        },
        tokensEstimate: {
            type: Number,
            default: 0,
            min: 0
        },
        isContinuation: {
            type: Boolean,
            default: false
        },
        embedding: {
            type: [Number],
            default: []
        },
        embeddingProvider: {
            type: String,
            default: "local-hash"
        },
        embeddingModel: {
            type: String,
            default: ""
        },
        embeddingDimension: {
            type: Number,
            default: 0
        },
        embeddingVersion: {
            type: String,
            default: "v1"
        },
        embeddingTaskType: {
            type: String,
            default: "RETRIEVAL_DOCUMENT"
        },
        embeddedAt: {
            type: Date,
            default: Date.now
        },
        commitSha: {
            type: String,
            default: null
        }
    },
    {
        timestamps: true,
        collection: "code_chunks"
    }
);

codeChunkSchema.index({ repositoryId: 1, indexVersion: 1, fileId: 1, chunkIndex: 1 }, { unique: true });
codeChunkSchema.index({ repositoryId: 1, indexVersion: 1, filePath: 1, startLine: 1 });
codeChunkSchema.index({ repositoryId: 1, indexVersion: 1, embeddingProvider: 1, embeddingModel: 1, embeddingDimension: 1 });
codeChunkSchema.index({ repositoryId: 1, chunkHash: 1 });
codeChunkSchema.index({ repositoryId: 1, symbolName: 1 });
codeChunkSchema.index(
    { content: "text", symbolName: "text", filePath: "text", summary: "text" },
    { default_language: "none", language_override: "textLanguage" }
);

module.exports = mongoose.model("CodeChunk", codeChunkSchema);
