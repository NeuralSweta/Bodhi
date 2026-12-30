const mongoose = require("mongoose");

const aiTelemetrySchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            default: null,
            index: true
        },
        conversationId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "MentorConversation",
            default: null
        },
        provider: { type: String, required: true },
        model: { type: String, required: true },
        taskType: { type: String, default: "mentor" },
        inputTokens: { type: Number, default: 0 },
        outputTokens: { type: Number, default: 0 },
        estimatedCostUsd: { type: Number, default: null },
        latencyMs: { type: Number, default: 0 },
        retryCount: { type: Number, default: 0 },
        fallbackUsed: { type: Boolean, default: false },
        success: { type: Boolean, default: true },
        failureReason: { type: String, default: null }
    },
    {
        timestamps: true,
        collection: "ai_telemetry"
    }
);

aiTelemetrySchema.index({ createdAt: -1 });

module.exports = mongoose.model("AITelemetry", aiTelemetrySchema);
