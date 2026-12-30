const asyncHandler = require("../../utils/asyncHandler");
const analysisService = require("./analysis.service");
const jobQueue = require("../../jobs/jobQueue");
const { reembedRepositoryChunks } = require("./embedding.service");

const analyzeRepository = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const { force } = req.validated.body || {};

    const result = await analysisService.enqueueAnalysis(repositoryId, { force });
    const statusCode = result.alreadyRunning || result.reused ? 200 : 202;

    return res.status(statusCode).json({
        success: true,
        data: {
            repositoryId: result.repositoryId,
            jobId: result.job._id,
            status: result.job.status,
            progress: result.job.progress,
            currentStage: result.job.currentStage,
            alreadyRunning: result.alreadyRunning,
            reused: Boolean(result.reused),
            job: result.job
        }
    });
});

const cancelAnalysis = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const result = jobQueue.cancel(repositoryId, "Cancelled by API user");
    return res.status(200).json({
        success: true,
        data: {
            repositoryId,
            ...result
        }
    });
});

const reembedRepository = asyncHandler(async (req, res) => {
    const { repositoryId } = req.validated.params;
    const result = await reembedRepositoryChunks(repositoryId);
    return res.status(200).json({
        success: true,
        data: result
    });
});

const getJobStatus = asyncHandler(async (req, res) => {
    const { repositoryId, jobId } = req.validated.params;
    const job = await analysisService.getAnalysisJob(repositoryId, jobId);

    return res.status(200).json({
        success: true,
        data: { job }
    });
});

module.exports = {
    analyzeRepository,
    cancelAnalysis,
    reembedRepository,
    getJobStatus
};
