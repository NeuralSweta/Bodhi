const mongoose = require("mongoose");

const sourceReferenceSchema = new mongoose.Schema(
    {
        path: { type: String, required: true },
        startLine: { type: Number, default: null },
        endLine: { type: Number, default: null },
        symbolName: { type: String, default: null },
        symbolMatchStatus: { type: String, default: "none" },
        evidenceType: {
            type: String,
            enum: ["chunk", "file", "symbol", "relationship", "metadata", "entry_point"],
            default: "chunk"
        },
        reason: { type: String, default: "" },
        commitSha: { type: String, default: null },
        indexVersion: { type: Number, default: null },
        verificationStatus: { type: String, default: "retrieved_and_validated" },
        confidence: {
            type: String,
            enum: ["high", "medium", "low"],
            default: "medium"
        }
    },
    { _id: false }
);

const messageSchema = new mongoose.Schema(
    {
        role: {
            type: String,
            enum: ["user", "assistant"],
            required: true
        },
        content: {
            type: String,
            required: true,
            maxlength: 30000
        },
        sources: {
            type: [sourceReferenceSchema],
            default: []
        },
        mode: {
            type: String,
            enum: ["beginner", "intermediate", "advanced", "interview", "walkthrough", "debugging", "architecture"],
            default: "beginner"
        },
        language: {
            type: String,
            enum: ["english", "hinglish"],
            default: "english"
        },
        verification: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        nextSteps: {
            type: [String],
            default: []
        },
        model: {
            type: String,
            default: null
        },
        provider: {
            type: String,
            default: null
        },
        usage: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        }
    },
    {
        timestamps: true,
        _id: true
    }
);

const mentorConversationSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true,
            index: true
        },
        title: {
            type: String,
            default: null,
            maxlength: 120
        },
        preferredMode: {
            type: String,
            enum: ["beginner", "intermediate", "advanced", "interview", "walkthrough", "debugging", "architecture"],
            default: "beginner"
        },
        preferredLanguage: {
            type: String,
            enum: ["auto", "english", "hinglish"],
            default: "auto"
        },
        messages: {
            type: [messageSchema],
            default: []
        }
    },
    {
        timestamps: true,
        collection: "mentor_conversations"
    }
);

mentorConversationSchema.index({ repositoryId: 1, updatedAt: -1 });

module.exports = mongoose.model("MentorConversation", mentorConversationSchema);
