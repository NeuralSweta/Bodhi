const mongoose = require("mongoose");

const analysisJobSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true,
            index: true
        },
        status: {
            type: String,
            enum: ["queued", "processing", "completed", "failed", "cancelled"],
            default: "queued",
            index: true
        },
        progress: {
            type: Number,
            default: 0,
            min: 0,
            max: 100
        },
        currentStage: {
            type: String,
            default: "queued"
        },
        commitSha: {
            type: String,
            default: null
        },
        stats: {
            filesDiscovered: { type: Number, default: 0 },
            filesParsed: { type: Number, default: 0 },
            filesFailed: { type: Number, default: 0 },
            symbolsExtracted: { type: Number, default: 0 },
            relationshipsExtracted: { type: Number, default: 0 }
        },
        error: {
            message: { type: String, default: null },
            code: { type: String, default: null }
        },
        startedAt: { type: Date, default: null },
        completedAt: { type: Date, default: null }
    },
    {
        timestamps: true,
        collection: "analysis_jobs"
    }
);

analysisJobSchema.index({ repositoryId: 1, createdAt: -1 });

module.exports = mongoose.model("AnalysisJob", analysisJobSchema);
