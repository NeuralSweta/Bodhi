
const express = require("express");
const { z } = require("zod");
const { validateRequest } = require("../../middleware/validateRequest");
const { requireDatabase } = require("../../middleware/requireDatabase");
const repositoryController = require("./repository.controller");
const analysisRoutes = require("../analysis/analysis.routes");
const architectureRoutes = require("../architecture/architecture.routes");
const mentorRoutes = require("../mentor/mentor.routes");

const router = express.Router();

const objectIdSchema = z.string().regex(
    /^[a-fA-F0-9]{24}$/,
    "Invalid repositoryId format"
);

const createRepoSchema = {
    body: z.object({
        repoUrl: z.string().trim().min(1, "GitHub repository URL is required")
    })
};

const repoParamsSchema = {
    params: z.object({
        repositoryId: objectIdSchema
    })
};

const treeQuerySchema = {
    params: repoParamsSchema.params,
    query: z.object({
        search: z.string().trim().max(200).optional()
    })
};

const fileContentQuerySchema = {
    params: repoParamsSchema.params,
    query: z.object({
        path: z.string().trim().min(1, "File path is required").max(500)
    })
};

router.use(requireDatabase);

router.post("/", validateRequest(createRepoSchema), repositoryController.createRepository);
router.get("/:repositoryId", validateRequest(repoParamsSchema), repositoryController.getRepository);
router.get("/:repositoryId/tree", validateRequest(treeQuerySchema), repositoryController.getRepositoryTree);
router.get("/:repositoryId/statistics", validateRequest(repoParamsSchema), repositoryController.getRepositoryStatistics);
router.get("/:repositoryId/files/content", validateRequest(fileContentQuerySchema), repositoryController.getRepositoryFileContent);

// Nested feature routes for /api/v1/repositories/:repositoryId/*
router.use("/:repositoryId", analysisRoutes);
router.use("/:repositoryId", architectureRoutes);
router.use("/:repositoryId", mentorRoutes);

module.exports = router;
