const express = require("express");
const { z } = require("zod");
const { rateLimit } = require("express-rate-limit");
const { validateRequest } = require("../../middleware/validateRequest");
const mentorController = require("./mentor.controller");

const router = express.Router({ mergeParams: true });

const objectIdSchema = z.string().regex(
    /^[a-fA-F0-9]{24}$/,
    "Invalid ID format."
);

const repositoryParams = z.object({
    repositoryId: objectIdSchema
});

const chatLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many AI Mentor requests. Please try again later.",
        code: "MENTOR_RATE_LIMIT"
    }
});

const chatSchema = {
    params: repositoryParams,
    body: z.object({
        question: z.string().trim().min(1).max(3000),
        conversationId: objectIdSchema.optional()
    })
};

const conversationSchema = {
    params: z.object({
        repositoryId: objectIdSchema,
        conversationId: objectIdSchema
    })
};

const renameSchema = {
    params: z.object({
        repositoryId: objectIdSchema,
        conversationId: objectIdSchema
    }),
    body: z.object({
        title: z.string().trim().max(120)
    })
};

router.post(
    "/mentor/chat",
    chatLimiter,
    validateRequest(chatSchema),
    mentorController.chat
);

router.get(
    "/mentor/conversations",
    validateRequest({ params: repositoryParams }),
    mentorController.listConversations
);

router.get(
    "/mentor/conversations/:conversationId",
    validateRequest(conversationSchema),
    mentorController.getConversation
);

router.delete(
    "/mentor/conversations/:conversationId",
    validateRequest(conversationSchema),
    mentorController.deleteConversation
);

router.patch(
    "/mentor/conversations/:conversationId/rename",
    validateRequest(renameSchema),
    mentorController.renameConversation
);

module.exports = router;

