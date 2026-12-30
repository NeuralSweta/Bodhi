const mongoose = require("mongoose");

const analysisJobSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true,
            index: true
        },
        indexVersion: {
            type: Number,
            default: null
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
        workerId: {
            type: String,
            default: null
        },
        leaseExpiresAt: {
            type: Date,
            default: null
        },
        heartbeatAt: {
            type: Date,
            default: null
        },
        attempts: {
            type: Number,
            default: 0,
            min: 0
        },
        maxAttempts: {
            type: Number,
            default: 2,
            min: 1
        },
        stats: {
            filesDiscovered: { type: Number, default: 0 },
            filesSelected: { type: Number, default: 0 },
            filesParsed: { type: Number, default: 0 },
            filesFailed: { type: Number, default: 0 },
            filesSkipped: { type: Number, default: 0 },
            filesUnsupported: { type: Number, default: 0 },
            filesExcludedByLimit: { type: Number, default: 0 },
            reusedUnchangedFiles: { type: Number, default: 0 },
            symbolsExtracted: { type: Number, default: 0 },
            relationshipsExtracted: { type: Number, default: 0 },
            chunksCreated: { type: Number, default: 0 },
            chunksOmitted: { type: Number, default: 0 },
            totalBytesDiscovered: { type: Number, default: 0 },
            indexedContentBytes: { type: Number, default: 0 },
            totalLinesIndexed: { type: Number, default: 0 }
        },
        error: {
            message: { type: String, default: null },
            code: { type: String, default: null },
            category: { type: String, default: null }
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
analysisJobSchema.index({ status: 1, leaseExpiresAt: 1 });

module.exports = mongoose.model("AnalysisJob", analysisJobSchema);
