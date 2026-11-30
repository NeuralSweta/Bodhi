const mongoose = require("mongoose");

const codeRelationshipSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true
        },
        sourceFileId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "RepositoryFile",
            required: true
        },
        targetFileId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "RepositoryFile",
            default: null
        },
        sourceFilePath: {
            type: String,
            required: true
        },
        targetFilePath: {
            type: String,
            default: null
        },
        targetModule: {
            type: String,
            required: true
        },
        isExternal: {
            type: Boolean,
            default: false
        },
        sourceSymbolId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "CodeSymbol",
            default: null
        },
        targetSymbolId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "CodeSymbol",
            default: null
        },
        relationshipType: {
            type: String,
            enum: ["imports", "calls", "extends", "implements", "references"],
            required: true
        },
        confidence: {
            type: Number,
            default: 1.0,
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
        collection: "code_relationships"
    }
);

codeRelationshipSchema.index({ repositoryId: 1, sourceFileId: 1 });
codeRelationshipSchema.index({ repositoryId: 1, targetFileId: 1 });
codeRelationshipSchema.index({ repositoryId: 1, relationshipType: 1 });

module.exports = mongoose.model("CodeRelationship", codeRelationshipSchema);
