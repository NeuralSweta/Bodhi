const asyncHandler = require("../../utils/asyncHandler");
const mentorService = require("./mentor.service");

const chat = asyncHandler(async (req, res) => {
    const result = await mentorService.sendMentorMessage({
        repositoryId: req.validated.params.repositoryId,
        question: req.validated.body.question,
        conversationId: req.validated.body.conversationId
    });

    res.status(200).json({
        success: true,
        data: result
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
    getConversation,
    listConversations,
    deleteConversation,
    renameConversation
};
