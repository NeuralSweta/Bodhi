const mongoose = require("mongoose");

const codeSymbolSchema = new mongoose.Schema(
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
            required: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        type: {
            type: String,
            enum: ["function", "class", "method", "variable", "interface", "type_alias", "struct", "enum", "module", "namespace"],
            required: true
        },
        language: {
            type: String,
            required: true
        },
        signature: {
            type: String,
            default: ""
        },
        parentSymbol: {
            type: String,
            default: null
        },
        visibility: {
            type: String,
            enum: ["public", "private", "protected", "internal", "unknown"],
            default: "unknown"
        },
        docComment: {
            type: String,
            default: ""
        },
        summary: {
            type: String,
            default: ""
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
        exported: {
            type: Boolean,
            default: false
        },
        parseMethod: {
            type: String,
            enum: ["ast", "fallback"],
            default: "ast"
        },
        confidence: {
            type: Number,
            default: 0.9,
            min: 0,
            max: 1
        },
        commitSha: {
            type: String,
            default: null
        }
    },
    {
        timestamps: true,
        collection: "code_symbols"
    }
);

codeSymbolSchema.index({ repositoryId: 1, indexVersion: 1, fileId: 1 });
codeSymbolSchema.index({ repositoryId: 1, indexVersion: 1, type: 1 });
codeSymbolSchema.index({ repositoryId: 1, indexVersion: 1, name: 1 });
codeSymbolSchema.index({ repositoryId: 1, indexVersion: 1, filePath: 1, startLine: 1 });
codeSymbolSchema.index(
    { name: "text", signature: "text", filePath: "text" },
    { default_language: "none", language_override: "textLanguage" }
);

module.exports = mongoose.model("CodeSymbol", codeSymbolSchema);
