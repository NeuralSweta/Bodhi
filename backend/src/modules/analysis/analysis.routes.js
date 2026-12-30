const express = require("express");
const { z } = require("zod");
const { validateRequest } = require("../../middleware/validateRequest");
const analysisController = require("./analysis.controller");

const router = express.Router({ mergeParams: true });

const objectIdSchema = z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid identifier format");

const analyzeSchema = {
    params: z.object({
        repositoryId: objectIdSchema
    }),
    body: z
        .object({
            force: z.boolean().optional().default(false)
        })
        .optional()
        .default({ force: false })
};

const repoParamsSchema = {
    params: z.object({
        repositoryId: objectIdSchema
    })
};

const jobParamsSchema = {
    params: z.object({
        repositoryId: objectIdSchema,
        jobId: objectIdSchema
    })
};

router.post("/analyze", validateRequest(analyzeSchema), analysisController.analyzeRepository);
router.post("/analyze/cancel", validateRequest(repoParamsSchema), analysisController.cancelAnalysis);
router.post("/reembed", validateRequest(repoParamsSchema), analysisController.reembedRepository);
router.get("/jobs/:jobId", validateRequest(jobParamsSchema), analysisController.getJobStatus);

module.exports = router;
