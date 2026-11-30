const axios = require("axios");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");

const groqClient = axios.create({
    baseURL: "https://api.groq.com/openai/v1",
    timeout: env.GROQ_TIMEOUT_MS,
    headers: {
        "Content-Type": "application/json"
    }
});

const createChatCompletion = async (messages) => {
    if (!env.isGroqConfigured) {
        throw new ApiError(
            503,
            "Groq API is not configured. Add GROQ_API_KEY to backend/.env.",
            "AI_PROVIDER_NOT_CONFIGURED"
        );
    }

    try {
        const { data } = await groqClient.post(
            "/chat/completions",
            {
                model: env.GROQ_MODEL,
                messages,
                temperature: 0.2,
                max_completion_tokens: 1400
            },
            {
                headers: {
                    Authorization: `Bearer ${env.GROQ_API_KEY}`
                }
            }
        );

        const content = data?.choices?.[0]?.message?.content;

        if (!content || typeof content !== "string") {
            throw new ApiError(
                502,
                "Groq returned an empty or invalid response.",
                "AI_EMPTY_RESPONSE"
            );
        }

        return {
            content: content.trim(),
            model: data.model || env.GROQ_MODEL,
            usage: data.usage || null
        };
    } catch (error) {
        if (error instanceof ApiError) {
            throw error;
        }

        const status = error.response?.status;

        if (status === 401 || status === 403) {
            throw new ApiError(
                502,
                "Groq authentication failed. Check the API key configured in backend/.env.",
                "AI_AUTH_ERROR"
            );
        }

        if (status === 429) {
            throw new ApiError(
                503,
                "Groq rate limit reached. Please wait and try again.",
                "AI_RATE_LIMIT"
            );
        }

        if (status === 400) {
            throw new ApiError(
                502,
                error.response?.data?.error?.message || "Groq rejected the request.",
                "AI_BAD_REQUEST"
            );
        }

        if (error.code === "ECONNABORTED") {
            throw new ApiError(
                504,
                "The AI request timed out. Please try again.",
                "AI_TIMEOUT"
            );
        }

        throw new ApiError(
            502,
            "Unable to get a response from the Groq AI service.",
            "AI_PROVIDER_ERROR"
        );
    }
};

module.exports = { createChatCompletion };
