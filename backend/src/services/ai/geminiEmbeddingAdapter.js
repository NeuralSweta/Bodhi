const ApiError = require("../../utils/ApiError");
const { normalizeProviderError, telemetryTracker } = require("./aiProvider.interface");

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const VALID_TASK_TYPES = new Set(["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]);
const MAX_BATCH_SIZE = 100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const parseRetryAfterMs = (response, attempt) => {
    const header = response?.headers?.get?.("retry-after");
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) {
        return Math.min(5000, Math.round(seconds * 1000));
    }
    return 350 * (attempt + 1);
};

class GeminiEmbeddingAdapter {
    constructor({
        apiKey = "",
        baseURL = "https://generativelanguage.googleapis.com/v1beta",
        defaultModel = "gemini-embedding-001",
        defaultDimensions = 3072,
        timeoutMs = 30000,
        maxRetries = 2
    } = {}) {
        this.name = "gemini";
        this.apiKey = String(apiKey || "").trim();
        this.baseURL = String(baseURL || "").replace(/\/+$/, "");
        this.defaultModel = defaultModel;
        this.defaultDimensions = defaultDimensions;
        this.timeoutMs = timeoutMs;
        this.maxRetries = maxRetries;
    }

    isConfigured() {
        return Boolean(this.baseURL && this.apiKey);
    }

    _validateVector(vec, expectedDimension) {
        if (!Array.isArray(vec) || vec.length === 0) {
            throw new ApiError(502, "gemini returned an empty or malformed embedding vector.", "AI_EMPTY_RESPONSE");
        }
        if (expectedDimension && vec.length !== expectedDimension) {
            throw new ApiError(
                502,
                `gemini returned embedding dimension ${vec.length}, expected ${expectedDimension}.`,
                "AI_EMPTY_RESPONSE"
            );
        }
        if (!vec.every((v) => typeof v === "number" && Number.isFinite(v))) {
            throw new ApiError(502, "gemini returned non-finite embedding values.", "AI_EMPTY_RESPONSE");
        }
        return vec;
    }

    async _fetchWithTimeout(url, options, externalSignal) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(new Error("Request timeout")), this.timeoutMs);

        const onExternalAbort = () => controller.abort(externalSignal.reason);
        if (externalSignal) {
            if (externalSignal.aborted) {
                clearTimeout(timeoutId);
                throw new ApiError(499, "Request cancelled by client", "REQUEST_CANCELLED");
            }
            externalSignal.addEventListener("abort", onExternalAbort, { once: true });
        }

        try {
            return await fetch(url, {
                ...options,
                signal: controller.signal
            });
        } catch (err) {
            if (externalSignal?.aborted) {
                throw new ApiError(499, "Request cancelled by client", "REQUEST_CANCELLED");
            }
            if (controller.signal.aborted || err?.name === "AbortError" || err?.code === "ABORT_ERR") {
                throw normalizeProviderError(this.name, null, null, "ABORT_ERR");
            }
            throw normalizeProviderError(this.name, null, err?.message, err?.code);
        } finally {
            clearTimeout(timeoutId);
            if (externalSignal) {
                externalSignal.removeEventListener("abort", onExternalAbort);
            }
        }
    }

    async _postWithRetries(url, body, signal) {
        let lastError = null;

        for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
            try {
                const response = await this._fetchWithTimeout(
                    url,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "x-goog-api-key": this.apiKey
                        },
                        body: JSON.stringify(body)
                    },
                    signal
                );

                if (!response.ok) {
                    const errBody = await response.json().catch(() => ({}));
                    const errMsg = errBody?.error?.message || `HTTP ${response.status}`;
                    if (RETRYABLE_STATUSES.has(response.status) && attempt < this.maxRetries) {
                        await sleep(parseRetryAfterMs(response, attempt));
                        continue;
                    }
                    throw normalizeProviderError(this.name, response.status, errMsg);
                }

                return await response.json();
            } catch (error) {
                lastError = error;
                if (
                    error instanceof ApiError &&
                    (error.code === "REQUEST_CANCELLED" ||
                        error.code === "AI_AUTH_ERROR" ||
                        error.code === "AI_BAD_REQUEST" ||
                        error.code === "AI_EMPTY_RESPONSE")
                ) {
                    break;
                }
                if (attempt < this.maxRetries) {
                    await sleep(350 * (attempt + 1));
                    continue;
                }
            }
        }

        throw lastError || new ApiError(502, "gemini embedding request failed.", "AI_PROVIDER_ERROR");
    }

    async embedTexts(texts, options = {}) {
        if (!this.isConfigured()) {
            throw new ApiError(503, "gemini embedding provider is not configured.", "EMBEDDING_NOT_CONFIGURED");
        }

        const list = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t || ""));
        if (list.length === 0) {
            return { embeddings: [], dimension: 0, latencyMs: 0 };
        }

        const taskType = options.taskType || "RETRIEVAL_DOCUMENT";
        if (!VALID_TASK_TYPES.has(taskType)) {
            throw new ApiError(400, `Unsupported Gemini embedding taskType: ${taskType}`, "AI_BAD_REQUEST");
        }

        const model = options.model || this.defaultModel;
        const expectedDimension = options.outputDimensionality ?? this.defaultDimensions;
        const startedAt = Date.now();
        const embeddings = [];

        try {
            if (list.length === 1) {
                const url = `${this.baseURL}/models/${encodeURIComponent(model)}:embedContent`;
                const data = await this._postWithRetries(
                    url,
                    {
                        model: `models/${model}`,
                        content: { parts: [{ text: list[0] }] },
                        taskType,
                        ...(expectedDimension ? { outputDimensionality: expectedDimension } : {})
                    },
                    options.signal
                );
                embeddings.push(this._validateVector(data?.embedding?.values, expectedDimension));
            } else {
                const url = `${this.baseURL}/models/${encodeURIComponent(model)}:batchEmbedContents`;
                for (let i = 0; i < list.length; i += MAX_BATCH_SIZE) {
                    const batch = list.slice(i, i + MAX_BATCH_SIZE);
                    const data = await this._postWithRetries(
                        url,
                        {
                            requests: batch.map((text) => ({
                                model: `models/${model}`,
                                content: { parts: [{ text }] },
                                taskType,
                                ...(expectedDimension ? { outputDimensionality: expectedDimension } : {})
                            }))
                        },
                        options.signal
                    );

                    if (!Array.isArray(data?.embeddings) || data.embeddings.length !== batch.length) {
                        throw new ApiError(
                            502,
                            "gemini batchEmbedContents returned mismatched embedding count.",
                            "AI_EMPTY_RESPONSE"
                        );
                    }

                    for (const item of data.embeddings) {
                        embeddings.push(this._validateVector(item?.values, expectedDimension));
                    }
                }
            }

            const latencyMs = Date.now() - startedAt;
            telemetryTracker.record({
                provider: this.name,
                model,
                latencyMs,
                success: true
            });

            return {
                embeddings,
                dimension: embeddings[0]?.length || 0,
                latencyMs
            };
        } catch (err) {
            telemetryTracker.record({
                provider: this.name,
                model,
                latencyMs: Date.now() - startedAt,
                success: false
            });
            throw err;
        }
    }
}

module.exports = {
    GeminiEmbeddingAdapter,
    VALID_TASK_TYPES,
    MAX_BATCH_SIZE
};
