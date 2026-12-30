const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { logger } = require("../../utils/logger");
const { OpenAICompatibleAdapter } = require("./openAICompatibleAdapter");
const { GeminiEmbeddingAdapter } = require("./geminiEmbeddingAdapter");
const { groqAdapter } = require("./groqProvider");
const {
    computeLocalEmbedding,
    telemetryTracker,
    LOCAL_EMBEDDING_DIMS
} = require("./aiProvider.interface");

const EMBEDDING_CONTRACT_VERSION = "v1";

const geminiAdapter = new GeminiEmbeddingAdapter({
    apiKey: env.GEMINI_API_KEY,
    baseURL: env.GEMINI_BASE_URL,
    defaultModel: env.GEMINI_EMBEDDING_MODEL,
    defaultDimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
    timeoutMs: env.GEMINI_TIMEOUT_MS,
    maxRetries: 2
});

const openaiAdapter = new OpenAICompatibleAdapter({
    name: "openai",
    baseURL: env.OPENAI_BASE_URL,
    apiKey: env.OPENAI_API_KEY,
    defaultModel: env.OPENAI_MODEL,
    timeoutMs: env.GROQ_TIMEOUT_MS,
    maxRetries: 1
});

const localAdapter = new OpenAICompatibleAdapter({
    name: "local",
    baseURL: env.LOCAL_AI_BASE_URL,
    apiKey: "",
    defaultModel: env.LOCAL_AI_MODEL,
    timeoutMs: env.GROQ_TIMEOUT_MS,
    maxRetries: 0
});

const ADAPTERS = {
    groq: groqAdapter,
    openai: openaiAdapter,
    local: localAdapter
};

/**
 * Selects provider + model tailored to the task type.
 */
const selectRouteForTask = (taskType = "beginner") => {
    const primaryProviderName = env.AI_PROVIDER;
    const primaryAdapter = ADAPTERS[primaryProviderName];

    const pickModel = (providerName) => {
        if (providerName === "groq") {
            if (taskType === "summary" || taskType === "rerank" || taskType === "intent") {
                return env.GROQ_FAST_MODEL || env.GROQ_MODEL;
            }
            if (taskType === "architecture" || taskType === "investigation" || taskType === "debugging") {
                return env.GROQ_REASONING_MODEL || env.GROQ_MODEL;
            }
            return env.GROQ_MODEL;
        }
        if (providerName === "openai") {
            return env.OPENAI_MODEL;
        }
        return env.LOCAL_AI_MODEL;
    };

    const routes = [];
    if (primaryAdapter?.isConfigured()) {
        routes.push({
            provider: primaryProviderName,
            adapter: primaryAdapter,
            model: pickModel(primaryProviderName),
            isFallback: false
        });
    }

    if (env.AI_ENABLE_FALLBACK) {
        if (primaryProviderName === "groq" && primaryAdapter?.isConfigured()) {
            const primaryModel = pickModel("groq");
            const hasExplicitFastModel = Boolean(process.env.GROQ_FAST_MODEL && process.env.GROQ_FAST_MODEL.trim());
            const allowDefaultFastFallback = env.GROQ_MODEL === "llama-3.3-70b-versatile";
            const fallbackModel = (hasExplicitFastModel || allowDefaultFastFallback)
                ? (primaryModel === env.GROQ_FAST_MODEL ? env.GROQ_MODEL : env.GROQ_FAST_MODEL)
                : "";
            if (fallbackModel && fallbackModel !== primaryModel) {
                routes.push({
                    provider: "groq",
                    adapter: primaryAdapter,
                    model: fallbackModel,
                    isFallback: true,
                    fallbackReason: "primary_model_unavailable"
                });
            }
        }

        for (const candidateName of ["groq", "openai", "local"]) {
            if (candidateName === primaryProviderName) continue;
            const candidate = ADAPTERS[candidateName];
            if (candidate?.isConfigured()) {
                routes.push({
                    provider: candidateName,
                    adapter: candidate,
                    model: pickModel(candidateName),
                    isFallback: true,
                    fallbackReason: "primary_provider_unavailable"
                });
            }
        }
    }

    return routes;
};

/**
 * Safe provider routing with non-corrupting stream fallback:
 * - If no tokens were emitted yet, fallback retries transparently.
 * - If partial tokens were already emitted before failure, an explicit `onReset`
 *   event is fired before trying the fallback route so partial generations never concatenate.
 */
const runWithRouting = async ({
    taskType = "beginner",
    messages,
    stream = false,
    onToken,
    onReset,
    onStatus,
    signal,
    temperature,
    maxTokens,
    routesOverride = null
}) => {
    const routes = Array.isArray(routesOverride) ? routesOverride : selectRouteForTask(taskType);

    if (routes.length === 0) {
        throw new ApiError(
            503,
            "No AI provider is configured. Add GROQ_API_KEY (or OPENAI_API_KEY / LOCAL_AI_BASE_URL) to backend/.env.",
            "AI_PROVIDER_NOT_CONFIGURED"
        );
    }

    let lastError = null;
    let primaryError = null;
    const primaryRoute = routes[0];
    let emittedAnyToken = false;

    for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        let routeEmittedToken = false;

        if (i > 0) {
            if (emittedAnyToken && typeof onReset === "function") {
                onReset({
                    reason: lastError?.message || route.fallbackReason || "provider_failed_mid_stream",
                    fromProvider: routes[i - 1].provider,
                    fromModel: routes[i - 1].model,
                    toProvider: route.provider,
                    toModel: route.model
                });
                emittedAnyToken = false;
            }
            if (typeof onStatus === "function") {
                onStatus({
                    stage: "fallback_retry",
                    provider: route.provider,
                    model: route.model,
                    attempt: i + 1
                });
            }
        }

        try {
            const options = {
                model: route.model,
                temperature,
                maxTokens,
                signal,
                isFallback: route.isFallback
            };

            const wrappedOnToken = (delta) => {
                if (delta) {
                    emittedAnyToken = true;
                    routeEmittedToken = true;
                }
                if (typeof onToken === "function") {
                    onToken(delta);
                }
            };

            const result = stream
                ? await route.adapter.streamChatCompletion(messages, { ...options, onToken: wrappedOnToken })
                : await route.adapter.chatCompletion(messages, options);

            if (route.isFallback) {
                logger.warn("AI request completed via fallback route", {
                    fromProvider: primaryRoute.provider,
                    fromModel: primaryRoute.model,
                    toProvider: route.provider,
                    toModel: route.model,
                    reason: lastError?.code || route.fallbackReason
                });
            }

            return {
                ...result,
                taskType,
                retryCount: i,
                fallbackUsed: route.isFallback,
                hadPartialReset: routeEmittedToken && i > 0,
                fallbackFrom: route.isFallback
                    ? { provider: primaryRoute.provider, model: primaryRoute.model, reason: lastError?.message || route.fallbackReason }
                    : null
            };
        } catch (error) {
            if (i === 0) {
                primaryError = error;
                lastError = error;
            } else if (!/does not exist|not have access/i.test(error?.message || "")) {
                lastError = error;
            }
            if (signal?.aborted || (error instanceof ApiError && (error.code === "REQUEST_CANCELLED" || error.code === "AI_BAD_REQUEST"))) {
                throw error;
            }
        }
    }

    throw lastError || primaryError || new ApiError(502, "All configured AI providers failed.", "AI_PROVIDER_ERROR");
};

const isEmbeddingFallbackAllowed = () =>
    env.NODE_ENV !== "production" && env.AI_ENABLE_FALLBACK !== false;

/**
 * Returns the currently configured embedding contract metadata.
 */
const getActiveEmbeddingContract = () => {
    if (env.EMBEDDING_PROVIDER === "gemini") {
        if (geminiAdapter.isConfigured()) {
            return {
                provider: "gemini",
                model: env.GEMINI_EMBEDDING_MODEL,
                dimension: env.GEMINI_EMBEDDING_DIMENSIONS,
                version: EMBEDDING_CONTRACT_VERSION,
                documentTaskType: "RETRIEVAL_DOCUMENT",
                queryTaskType: "RETRIEVAL_QUERY",
                isLexicalFeatureHash: false
            };
        }
        if (!isEmbeddingFallbackAllowed()) {
            throw new ApiError(
                503,
                "GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini in strict mode.",
                "EMBEDDING_NOT_CONFIGURED"
            );
        }
    }
    if (env.EMBEDDING_PROVIDER === "openai" && openaiAdapter.isConfigured()) {
        return {
            provider: "openai",
            model: env.OPENAI_EMBEDDING_MODEL,
            dimension: null, // Determined from provider response
            version: EMBEDDING_CONTRACT_VERSION,
            isLexicalFeatureHash: false
        };
    }
    if (env.EMBEDDING_PROVIDER === "local" && localAdapter.isConfigured()) {
        return {
            provider: "local",
            model: env.LOCAL_EMBEDDING_MODEL,
            dimension: null,
            version: EMBEDDING_CONTRACT_VERSION,
            isLexicalFeatureHash: false
        };
    }
    return {
        provider: "local-hash",
        model: "deterministic-ngram-128d",
        dimension: LOCAL_EMBEDDING_DIMS,
        version: EMBEDDING_CONTRACT_VERSION,
        isLexicalFeatureHash: true
    };
};

/**
 * Single embedding entry point used by both indexing and retrieval.
 * Validates dimensions and records fallback cleanly if an external provider fails.
 */
const embedTexts = async (texts, options = {}) => {
    const list = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t || ""));
    if (list.length === 0) {
        return {
            provider: env.EMBEDDING_PROVIDER,
            model: "none",
            dimension: 0,
            version: EMBEDDING_CONTRACT_VERSION,
            fallbackUsed: false,
            fallbackReason: null,
            embeddings: []
        };
    }

    const requestedProvider = options.provider || env.EMBEDDING_PROVIDER;
    const taskType = options.taskType || "RETRIEVAL_DOCUMENT";

    if (requestedProvider === "gemini" && !geminiAdapter.isConfigured()) {
        if (options.strict || !isEmbeddingFallbackAllowed()) {
            throw new ApiError(
                503,
                "GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini.",
                "EMBEDDING_NOT_CONFIGURED"
            );
        }
    }

    if (requestedProvider === "gemini" && geminiAdapter.isConfigured()) {
        try {
            const res = await geminiAdapter.embedTexts(list, {
                model: env.GEMINI_EMBEDDING_MODEL,
                taskType,
                outputDimensionality: env.GEMINI_EMBEDDING_DIMENSIONS,
                signal: options.signal
            });
            return {
                provider: "gemini",
                model: env.GEMINI_EMBEDDING_MODEL,
                dimension: res.dimension,
                version: EMBEDDING_CONTRACT_VERSION,
                taskType,
                latencyMs: res.latencyMs,
                isLexicalFeatureHash: false,
                fallbackUsed: false,
                fallbackReason: null,
                embeddings: res.embeddings
            };
        } catch (err) {
            if (options.strict) throw err;
            logger.warn("Gemini embeddings failed; falling back to local-hash lexical feature vectors", {
                message: err.message
            });
            return {
                provider: "local-hash",
                model: "deterministic-ngram-128d",
                dimension: LOCAL_EMBEDDING_DIMS,
                version: EMBEDDING_CONTRACT_VERSION,
                taskType,
                isLexicalFeatureHash: true,
                fallbackUsed: true,
                fallbackReason: err.message,
                embeddings: list.map((t) => computeLocalEmbedding(t))
            };
        }
    }

    if (requestedProvider === "openai" && openaiAdapter.isConfigured()) {
        try {
            const vectors = await openaiAdapter.createEmbeddings(list, {
                model: env.OPENAI_EMBEDDING_MODEL,
                signal: options.signal
            });
            const dim = Array.isArray(vectors[0]) ? vectors[0].length : 0;
            if (vectors.length !== list.length || dim === 0 || vectors.some((v) => !Array.isArray(v) || v.length !== dim)) {
                throw new Error("OpenAI returned invalid embedding dimensions");
            }
            return {
                provider: "openai",
                model: env.OPENAI_EMBEDDING_MODEL,
                dimension: dim,
                version: EMBEDDING_CONTRACT_VERSION,
                isLexicalFeatureHash: false,
                fallbackUsed: false,
                fallbackReason: null,
                embeddings: vectors
            };
        } catch (err) {
            if (options.strict) throw err;
            logger.warn("OpenAI embeddings failed; falling back to local-hash lexical feature vectors", {
                message: err.message
            });
            return {
                provider: "local-hash",
                model: "deterministic-ngram-128d",
                dimension: LOCAL_EMBEDDING_DIMS,
                version: EMBEDDING_CONTRACT_VERSION,
                isLexicalFeatureHash: true,
                fallbackUsed: true,
                fallbackReason: err.message,
                embeddings: list.map((t) => computeLocalEmbedding(t))
            };
        }
    }

    if (requestedProvider === "local" && localAdapter.isConfigured()) {
        try {
            const vectors = await localAdapter.createEmbeddings(list, {
                model: env.LOCAL_EMBEDDING_MODEL,
                signal: options.signal
            });
            const dim = Array.isArray(vectors[0]) ? vectors[0].length : 0;
            if (vectors.length !== list.length || dim === 0 || vectors.some((v) => !Array.isArray(v) || v.length !== dim)) {
                throw new Error("Local embedding provider returned invalid embedding dimensions");
            }
            return {
                provider: "local",
                model: env.LOCAL_EMBEDDING_MODEL,
                dimension: dim,
                version: EMBEDDING_CONTRACT_VERSION,
                isLexicalFeatureHash: false,
                fallbackUsed: false,
                fallbackReason: null,
                embeddings: vectors
            };
        } catch (err) {
            if (options.strict) throw err;
            logger.warn("Local AI embeddings failed; falling back to local-hash lexical feature vectors", {
                message: err.message
            });
            return {
                provider: "local-hash",
                model: "deterministic-ngram-128d",
                dimension: LOCAL_EMBEDDING_DIMS,
                version: EMBEDDING_CONTRACT_VERSION,
                isLexicalFeatureHash: true,
                fallbackUsed: true,
                fallbackReason: err.message,
                embeddings: list.map((t) => computeLocalEmbedding(t))
            };
        }
    }

    return {
        provider: "local-hash",
        model: "deterministic-ngram-128d",
        dimension: LOCAL_EMBEDDING_DIMS,
        version: EMBEDDING_CONTRACT_VERSION,
        isLexicalFeatureHash: true,
        fallbackUsed: requestedProvider !== "local-hash",
        fallbackReason: requestedProvider !== "local-hash" ? `${requestedProvider}_not_configured` : null,
        embeddings: list.map((t) => computeLocalEmbedding(t))
    };
};

const getAICapabilities = () => ({
    configured: env.isAnyAIConfigured,
    activeProvider: env.AI_PROVIDER,
    providers: {
        groq: { configured: groqAdapter.isConfigured(), defaultModel: env.GROQ_MODEL, fastModel: env.GROQ_FAST_MODEL },
        openai: { configured: openaiAdapter.isConfigured(), defaultModel: env.OPENAI_MODEL },
        local: { configured: localAdapter.isConfigured(), defaultModel: env.LOCAL_AI_MODEL }
    },
    embeddings: getActiveEmbeddingContract(),
    speechToText: {
        backendWhisperAvailable: groqAdapter.isConfigured(),
        model: env.GROQ_WHISPER_MODEL
    },
    telemetry: telemetryTracker.getSnapshot()
});

module.exports = {
    EMBEDDING_CONTRACT_VERSION,
    geminiAdapter,
    selectRouteForTask,
    runWithRouting,
    getActiveEmbeddingContract,
    embedTexts,
    getAICapabilities
};
