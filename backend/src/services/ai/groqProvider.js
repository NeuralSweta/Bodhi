const env = require("../../config/env");
const { OpenAICompatibleAdapter } = require("./openAICompatibleAdapter");

const groqAdapter = new OpenAICompatibleAdapter({
    name: "groq",
    baseURL: env.GROQ_BASE_URL,
    apiKey: env.GROQ_API_KEY,
    defaultModel: env.GROQ_MODEL,
    timeoutMs: env.GROQ_TIMEOUT_MS,
    maxRetries: 1
});

/**
 * Backward-compatible chat completion helper used by existing callers and tests.
 */
const createChatCompletion = async (messages, options = {}) => {
    return groqAdapter.chatCompletion(messages, options);
};

const streamChatCompletion = async (messages, options = {}) => {
    return groqAdapter.streamChatCompletion(messages, options);
};

const transcribeAudio = async (params) => {
    return groqAdapter.transcribeAudio({
        ...params,
        model: params.model || env.GROQ_WHISPER_MODEL
    });
};

module.exports = {
    groqAdapter,
    createChatCompletion,
    streamChatCompletion,
    transcribeAudio
};
