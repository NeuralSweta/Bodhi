const asyncHandler = require("../../utils/asyncHandler");
const { redactAccidentalSecrets } = require("./evidenceVerifier.service");
const mentorService = require("./mentor.service");

const writeSseEvent = (res, event, data) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
};

const chat = asyncHandler(async (req, res) => {
    const result = await mentorService.sendMentorMessage({
        repositoryId: req.validated.params.repositoryId,
        question: req.validated.body.question,
        conversationId: req.validated.body.conversationId,
        mode: req.validated.body.mode,
        language: req.validated.body.language,
        focus: req.validated.body.focus
    });

    res.status(200).json({
        success: true,
        data: result
    });
});

const streamChat = async (req, res, next) => {
    const abortController = new AbortController();
    let headersSent = false;

    const triggerAbort = (reason) => {
        if (!abortController.signal.aborted) {
            abortController.abort(new Error(reason));
        }
    };

    // Only abort if the request was explicitly aborted OR the response socket closed before finishing.
    // Note: req "close" can fire normally in Node when the incoming body finishes reading.
    const onReqAborted = () => triggerAbort("Client request aborted");
    const onResClose = () => {
        if (!res.writableEnded && !res.writableFinished) {
            triggerAbort("Client connection closed before stream finished");
        }
    };

    req.on("aborted", onReqAborted);
    res.on("close", onResClose);

    const startSseIfNeeded = () => {
        if (headersSent) return;
        headersSent = true;
        res.status(200);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        if (typeof res.flushHeaders === "function") {
            res.flushHeaders();
        }
    };

    try {
        const result = await mentorService.streamMentorMessage(
            {
                repositoryId: req.validated.params.repositoryId,
                question: req.validated.body.question,
                conversationId: req.validated.body.conversationId,
                mode: req.validated.body.mode,
                language: req.validated.body.language,
                focus: req.validated.body.focus
            },
            {
                signal: abortController.signal,
                onStatus: (statusPayload) => {
                    startSseIfNeeded();
                    writeSseEvent(res, "status", statusPayload);
                },
                onMeta: (meta) => {
                    startSseIfNeeded();
                    writeSseEvent(res, "meta", meta);
                },
                onToken: (delta) => {
                    startSseIfNeeded();
                    writeSseEvent(res, "token", { delta });
                },
                onReset: (resetMeta) => {
                    startSseIfNeeded();
                    writeSseEvent(res, "reset", resetMeta);
                }
            }
        );

        if (!abortController.signal.aborted) {
            startSseIfNeeded();
            writeSseEvent(res, "done", result);
            res.end();
        }
    } catch (error) {
        if (abortController.signal.aborted || error?.code === "REQUEST_CANCELLED") {
            if (!res.writableEnded) res.end();
            return;
        }
        if (!headersSent) {
            return next(error);
        }
        writeSseEvent(res, "error", {
            code: error?.code || "STREAM_ERROR",
            message: redactAccidentalSecrets(error?.message || "Streaming response failed.")
        });
        res.end();
    } finally {
        req.off("aborted", onReqAborted);
        res.off("close", onResClose);
    }
};

const transcribeAudio = asyncHandler(async (req, res) => {
    const result = await mentorService.transcribeMentorAudio({
        audioBase64: req.validated.body.audioBase64,
        mimeType: req.validated.body.mimeType,
        language: req.validated.body.language
    });

    res.status(200).json({
        success: true,
        data: result
    });
});

const getCapabilities = asyncHandler(async (_req, res) => {
    res.status(200).json({
        success: true,
        data: mentorService.getMentorCapabilities()
    });
});

const getConversation = asyncHandler(async (req, res) => {
    const result = await mentorService.getMentorConversation({
        repositoryId: req.validated.params.repositoryId,
        conversationId: req.validated.params.conversationId
    });

    res.status(200).json({
        success: true,
        data: result
    });
});

const listConversations = asyncHandler(async (req, res) => {
    const result = await mentorService.listMentorConversations({
        repositoryId: req.validated.params.repositoryId
    });

    res.status(200).json({
        success: true,
        data: result
    });
});

const deleteConversation = asyncHandler(async (req, res) => {
    const result = await mentorService.deleteMentorConversation({
        repositoryId: req.validated.params.repositoryId,
        conversationId: req.validated.params.conversationId
    });

    res.status(200).json({
        success: true,
        data: result
    });
});

const renameConversation = asyncHandler(async (req, res) => {
    const result = await mentorService.renameMentorConversation({
        repositoryId: req.validated.params.repositoryId,
        conversationId: req.validated.params.conversationId,
        title: req.validated.body.title
    });

    res.status(200).json({
        success: true,
        data: result
    });
});

module.exports = {
    chat,
    streamChat,
    transcribeAudio,
    getCapabilities,
    getConversation,
    listConversations,
    deleteConversation,
    renameConversation
};
