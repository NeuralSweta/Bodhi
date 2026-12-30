const crypto = require("crypto");
const ApiError = require("../../utils/ApiError");

/**
 * Rough token count estimation (~4 chars per token for mixed prose/code).
 */
const estimateTokens = (text) => {
    if (!text) return 0;
    return Math.ceil(String(text).length / 4);
};

const estimateMessagesTokens = (messages = []) => {
    let total = 0;
    for (const msg of messages) {
        total += 4 + estimateTokens(msg?.content || "");
    }
    return total;
};

/**
 * Approximate USD per 1M tokens for well-known hosted models (advisory telemetry only).
 */
const MODEL_COST_PER_1M = {
    "llama-3.1-8b-instant": { input: 0.05, output: 0.08 },
    "llama-3.3-70b-versatile": { input: 0.59, output: 0.79 },
    "openai/gpt-oss-120b": { input: 0.15, output: 0.60 },
    "gpt-4o-mini": { input: 0.15, output: 0.60 },
    "gpt-4o": { input: 2.50, output: 10.00 }
};

const estimateCostUsd = (model, promptTokens = 0, completionTokens = 0) => {
    const pricing = MODEL_COST_PER_1M[model];
    if (!pricing) return null;
    const cost =
        (promptTokens / 1_000_000) * pricing.input +
        (completionTokens / 1_000_000) * pricing.output;
    return Number(cost.toFixed(6));
};

/**
 * Rolling in-memory AI usage & reliability telemetry.
 */
class AITelemetryTracker {
    constructor() {
        this.stats = new Map();
    }

    record({ provider, model, latencyMs = 0, success = true, usage = null, fallbackUsed = false }) {
        const key = `${provider}:${model}`;
        const existing = this.stats.get(key) || {
            provider,
            model,
            requests: 0,
            failures: 0,
            fallbacks: 0,
            totalLatencyMs: 0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0
        };

        existing.requests += 1;
        if (!success) existing.failures += 1;
        if (fallbackUsed) existing.fallbacks += 1;
        existing.totalLatencyMs += Math.max(0, Math.round(latencyMs));

        if (usage) {
            const pTokens = Number(usage.prompt_tokens || usage.promptTokens || 0);
            const cTokens = Number(usage.completion_tokens || usage.completionTokens || 0);
            const tTokens = Number(usage.total_tokens || usage.totalTokens || (pTokens + cTokens));
            existing.promptTokens += pTokens;
            existing.completionTokens += cTokens;
            existing.totalTokens += tTokens;
            const cost = estimateCostUsd(model, pTokens, cTokens);
            if (cost !== null) {
                existing.estimatedCostUsd = Number((existing.estimatedCostUsd + cost).toFixed(6));
            }
        }

        this.stats.set(key, existing);
    }

    getSnapshot() {
        return Array.from(this.stats.values()).map((item) => ({
            ...item,
            avgLatencyMs: item.requests > 0 ? Math.round(item.totalLatencyMs / item.requests) : 0,
            failureRate: item.requests > 0 ? Number((item.failures / item.requests).toFixed(4)) : 0
        }));
    }
}

const telemetryTracker = new AITelemetryTracker();

/**
 * Splits camelCase / snake_case / paths into normalized semantic tokens.
 */
const extractSemanticTokens = (text) => {
    const raw = String(text || "");
    const expanded = raw
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[._/\\:-]+/g, " ")
        .toLowerCase();
    return expanded.match(/[a-z0-9]{2,}/g) || [];
};

/**
 * Deterministic 128-dimensional L2-normalized feature-hashed embedding.
 * Combines unigrams, bigrams, and character trigrams for identifier + prose matching
 * with zero external API dependencies.
 */
const LOCAL_EMBEDDING_DIMS = 128;

const hashFeatureToBucket = (feature) => {
    const digest = crypto.createHash("sha256").update(feature).digest();
    const index = digest.readUInt16BE(0) % LOCAL_EMBEDDING_DIMS;
    const sign = (digest[2] & 1) === 0 ? 1 : -1;
    return { index, sign };
};

const computeLocalEmbedding = (text) => {
    const vec = new Array(LOCAL_EMBEDDING_DIMS).fill(0);
    const tokens = extractSemanticTokens(text).slice(0, 400);
    if (tokens.length === 0) {
        return vec;
    }

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        const { index, sign } = hashFeatureToBucket(`u:${token}`);
        vec[index] += sign * 1.5;

        if (i + 1 < tokens.length) {
            const bi = hashFeatureToBucket(`b:${token}_${tokens[i + 1]}`);
            vec[bi.index] += bi.sign * 1.0;
        }

        if (token.length >= 4) {
            for (let j = 0; j <= Math.min(token.length - 3, 6); j++) {
                const tri = hashFeatureToBucket(`c:${token.slice(j, j + 3)}`);
                vec[tri.index] += tri.sign * 0.35;
            }
        }
    }

    let normSq = 0;
    for (let i = 0; i < vec.length; i++) {
        normSq += vec[i] * vec[i];
    }
    const norm = Math.sqrt(normSq) || 1;
    for (let i = 0; i < vec.length; i++) {
        vec[i] = Number((vec[i] / norm).toFixed(5));
    }
    return vec;
};

const cosineSimilarity = (vecA, vecB) => {
    if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
        return 0;
    }
    let dot = 0;
    for (let i = 0; i < vecA.length; i++) {
        dot += vecA[i] * vecB[i];
    }
    return dot;
};

const normalizeProviderError = (providerName, status, message, code) => {
    if (status === 401 || status === 403) {
        return new ApiError(
            502,
            `${providerName} authentication failed. Check the API key configured in backend/.env.`,
            "AI_AUTH_ERROR"
        );
    }
    if (status === 429) {
        return new ApiError(
            503,
            `${providerName} rate limit reached. Please wait and try again.`,
            "AI_RATE_LIMIT"
        );
    }
    if (status === 400) {
        return new ApiError(
            502,
            message || `${providerName} rejected the request.`,
            "AI_BAD_REQUEST"
        );
    }
    if (code === "ABORT_ERR" || code === "ECONNABORTED" || code === "ETIMEDOUT") {
        return new ApiError(
            504,
            `The ${providerName} request timed out. Please try again.`,
            "AI_TIMEOUT"
        );
    }
    return new ApiError(
        502,
        message || `Unable to get a response from ${providerName}.`,
        "AI_PROVIDER_ERROR"
    );
};

module.exports = {
    estimateTokens,
    estimateMessagesTokens,
    estimateCostUsd,
    telemetryTracker,
    extractSemanticTokens,
    computeLocalEmbedding,
    cosineSimilarity,
    normalizeProviderError,
    LOCAL_EMBEDDING_DIMS
};
