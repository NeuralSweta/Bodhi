const mongoose = require("mongoose");

const codeSymbolSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true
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
            enum: ["function", "class", "method", "variable", "interface", "type_alias"],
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

codeSymbolSchema.index({ repositoryId: 1, fileId: 1 });
codeSymbolSchema.index({ repositoryId: 1, type: 1 });
codeSymbolSchema.index({ repositoryId: 1, name: 1 });

module.exports = mongoose.model("CodeSymbol", codeSymbolSchema);
