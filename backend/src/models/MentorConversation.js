
const mongoose = require("mongoose");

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
            maxlength: 20000
        },
        sources: {
            type: [
                {
                    path: { type: String, required: true },
                    reason: { type: String, default: "" }
                }
            ],
            default: []
        },
        model: {
            type: String,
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
