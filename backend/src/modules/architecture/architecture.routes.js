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
            .transform((val) => val !== "false")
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

router.get("/architecture", validateRequest(architectureQuerySchema), architectureController.getArchitecture);
router.get("/symbols", validateRequest(symbolsQuerySchema), architectureController.getSymbols);

module.exports = router;
