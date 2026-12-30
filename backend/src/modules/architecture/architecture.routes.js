const express = require("express");
const { z } = require("zod");
const { validateRequest } = require("../../middleware/validateRequest");
const architectureController = require("./architecture.controller");

const router = express.Router({ mergeParams: true });

const architectureQuerySchema = {
    params: z.object({
        repositoryId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid repositoryId format")
    }),
    query: z.object({
        page: z.coerce.number().int().positive().default(1),
        limit: z.coerce.number().int().min(1).max(500).default(200),
        includeExternal: z
            .enum(["true", "false"])
            .optional()
            .transform((val) => val !== "false"),
        focusPath: z.string().trim().max(300).optional().default(""),
        relationshipType: z.string().trim().max(40).optional().default(""),
        relLimit: z.coerce.number().int().min(50).max(1500).optional().default(500)
    })
};

const symbolsQuerySchema = {
    params: z.object({
        repositoryId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid repositoryId format")
    }),
    query: z.object({
        page: z.coerce.number().int().positive().default(1),
        limit: z.coerce.number().int().min(1).max(500).default(50),
        search: z.string().trim().max(200).optional().default(""),
        type: z.string().trim().max(50).optional().default(""),
        filePath: z.string().trim().max(500).optional().default(""),
        exported: z
            .enum(["true", "false"])
            .optional()
            .transform((val) => (val === undefined ? undefined : val === "true"))
    })
};

const objectIdSchema = z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid repositoryId format");

const graphQuerySchema = {
    params: z.object({ repositoryId: objectIdSchema }),
    query: z.object({
        indexVersion: z.coerce.number().int().positive().optional(),
        includeExternal: z.enum(["true", "false"]).optional().transform((val) => val === "true"),
        relationshipType: z.string().trim().max(40).optional().default("")
    })
};

const cyclesQuerySchema = {
    params: z.object({ repositoryId: objectIdSchema }),
    query: z.object({
        indexVersion: z.coerce.number().int().positive().optional(),
        relationshipType: z.string().trim().max(40).optional().default("")
    })
};

const impactQuerySchema = {
    params: z.object({ repositoryId: objectIdSchema }),
    query: z.object({
        targetPath: z.string().trim().min(1, "targetPath is required").max(500),
        indexVersion: z.coerce.number().int().positive().optional(),
        maxDepth: z.coerce.number().int().min(1).max(20).optional().default(10),
        relationshipType: z.string().trim().max(40).optional().default("")
    })
};

const diffQuerySchema = {
    params: z.object({ repositoryId: objectIdSchema }),
    query: z.object({
        baseVersion: z.coerce.number().int().positive(),
        targetVersion: z.coerce.number().int().positive(),
        includeExternal: z.enum(["true", "false"]).optional().transform((val) => val === "true")
    })
};

const flowsQuerySchema = {
    params: z.object({ repositoryId: objectIdSchema }),
    query: z.object({
        version: z.coerce.number().int().positive().optional(),
        indexVersion: z.coerce.number().int().positive().optional(),
        route: z.string().trim().max(200).optional().default(""),
        maxDepth: z.coerce.number().int().min(1).max(10).optional().default(5)
    })
};

const changeReviewSchema = {
    params: z.object({ repositoryId: objectIdSchema }),
    body: z.object({
        diff: z.string().min(1, "diff is required"),
        version: z.coerce.number().int().positive().optional(),
        indexVersion: z.coerce.number().int().positive().optional(),
        maxDepth: z.coerce.number().int().min(1).max(20).optional().default(10)
    })
};

const healthQuerySchema = {
    params: z.object({ repositoryId: objectIdSchema }),
    query: z.object({
        version: z.coerce.number().int().positive().optional(),
        indexVersion: z.coerce.number().int().positive().optional()
    })
};

router.get("/architecture", validateRequest(architectureQuerySchema), architectureController.getArchitecture);
router.get("/symbols", validateRequest(symbolsQuerySchema), architectureController.getSymbols);
router.get("/graph", validateRequest(graphQuerySchema), architectureController.getStaticGraph);
router.get("/cycles", validateRequest(cyclesQuerySchema), architectureController.getCycles);
router.get("/impact", validateRequest(impactQuerySchema), architectureController.getImpact);
router.get("/diff", validateRequest(diffQuerySchema), architectureController.getSnapshotDiff);
router.get("/flows", validateRequest(flowsQuerySchema), architectureController.getFlows);
router.post("/change-review", validateRequest(changeReviewSchema), architectureController.postChangeReview);
router.get("/health", validateRequest(healthQuerySchema), architectureController.getHealth);

module.exports = router;
