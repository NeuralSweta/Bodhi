const express = require("express");
const { z } = require("zod");
const { rateLimit } = require("express-rate-limit");
const env = require("../../config/env");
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
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => env.NODE_ENV === "test",
    message: {
        success: false,
        error: {
            code: "MENTOR_RATE_LIMIT",
            message: "Too many AI Mentor requests. Please try again later."
        }
    }
});

const focusSchema = z.object({
    filePath: z.string().trim().max(500).optional(),
    startLine: z.coerce.number().int().positive().optional(),
    endLine: z.coerce.number().int().positive().optional(),
    symbolName: z.string().trim().max(160).optional()
}).optional();

const chatBodySchema = z.object({
    question: z.string().trim().min(1).max(env.MENTOR_MAX_QUESTION_LENGTH),
    conversationId: objectIdSchema.optional(),
    mode: z.enum(["beginner", "intermediate", "advanced", "interview", "walkthrough", "debugging", "architecture"]).optional(),
    language: z.enum(["auto", "english", "hinglish"]).optional().default("auto"),
    focus: focusSchema
});

const chatSchema = {
    params: repositoryParams,
    body: chatBodySchema
};

const transcribeSchema = {
    params: repositoryParams,
    body: z.object({
        audioBase64: z.string().min(1).max(9_000_000),
        mimeType: z.string().trim().max(80).optional().default("audio/webm"),
        language: z.enum(["auto", "english", "hinglish"]).optional().default("auto")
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

router.get(
    "/mentor/capabilities",
    validateRequest({ params: repositoryParams }),
    mentorController.getCapabilities
);

router.post(
    "/mentor/chat",
    chatLimiter,
    validateRequest(chatSchema),
    mentorController.chat
);

router.post(
    "/mentor/chat/stream",
    chatLimiter,
    validateRequest(chatSchema),
    mentorController.streamChat
);

router.post(
    "/mentor/speech/transcribe",
    chatLimiter,
    validateRequest(transcribeSchema),
    mentorController.transcribeAudio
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
