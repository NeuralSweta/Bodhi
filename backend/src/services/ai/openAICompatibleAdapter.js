const ApiError = require("../../utils/ApiError");
const { normalizeProviderError, telemetryTracker } = require("./aiProvider.interface");

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sanitizeHeaderValue = (value) => {
    if (value === null || value === undefined) return null;
    const str = String(value).replace(/[\r\n\t]/g, "").trim();
    if (!str || str.length > 64) return null;
    return str;
};

const parseNonNegativeIntHeader = (value) => {
    const clean = sanitizeHeaderValue(value);
    if (clean === null || !/^\d+$/.test(clean)) return null;
    const num = Number(clean);
    return Number.isSafeInteger(num) ? num : null;
};

/**
 * Extracts ONLY allowlisted, non-sensitive rate-limit diagnostic headers from a 429 response.
 * Missing or malformed values remain null — never guessed or inferred.
 */
const extractRateLimitDiagnostics = (response) => {
    const status = typeof response?.status === "number" ? response.status : null;
    const getHeader = (name) => {
        try {
            return typeof response?.headers?.get === "function" ? response.headers.get(name) : null;
        } catch {
            return null;
        }
    };

    return {
        httpStatus: status,
        retryAfter: sanitizeHeaderValue(getHeader("retry-after")),
        remainingRequests: parseNonNegativeIntHeader(getHeader("x-ratelimit-remaining-requests")),
        remainingTokens: parseNonNegativeIntHeader(getHeader("x-ratelimit-remaining-tokens")),
        resetRequests: sanitizeHeaderValue(getHeader("x-ratelimit-reset-requests")),
        resetTokens: sanitizeHeaderValue(getHeader("x-ratelimit-reset-tokens"))
    };
};

class OpenAICompatibleAdapter {
    constructor({
        name,
        baseURL,
        apiKey = "",
        defaultModel,
        timeoutMs = 45000,
        maxRetries = 1
    }) {
        this.name = name;
        this.baseURL = String(baseURL || "").replace(/\/+$/, "");
        this.apiKey = apiKey;
        this.defaultModel = defaultModel;
        this.timeoutMs = timeoutMs;
        this.maxRetries = maxRetries;
    }

    isConfigured() {
        if (this.name === "local") {
            return Boolean(this.baseURL);
        }
        return Boolean(this.baseURL && this.apiKey);
    }

    _buildHeaders(extra = {}) {
        const headers = {
            "Content-Type": "application/json",
            ...extra
        };
        if (this.apiKey) {
            headers.Authorization = `Bearer ${this.apiKey}`;
        }
        return headers;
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
            if (err?.name === "AbortError") {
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

    async chatCompletion(messages, options = {}) {
        if (!this.isConfigured()) {
            throw new ApiError(
                503,
                `${this.name} AI provider is not configured.`,
                "AI_PROVIDER_NOT_CONFIGURED"
            );
        }

        const model = options.model || this.defaultModel;
        const temperature = options.temperature ?? 0.2;
        const maxTokens = options.maxTokens ?? 1800;
        const startedAt = Date.now();

        let lastError = null;

        for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
            try {
                const response = await this._fetchWithTimeout(
                    `${this.baseURL}/chat/completions`,
                    {
                        method: "POST",
                        headers: this._buildHeaders(),
                        body: JSON.stringify({
                            model,
                            messages,
                            temperature,
                            max_tokens: maxTokens,
                            stream: false
                        })
                    },
                    options.signal
                );

                if (!response.ok) {
                    const errBody = await response.json().catch(() => ({}));
                    const errMsg = errBody?.error?.message || `HTTP ${response.status}`;

                    if (RETRYABLE_STATUSES.has(response.status) && attempt < this.maxRetries) {
                        await sleep(350 * (attempt + 1));
                        continue;
                    }
                    const normalizedError = normalizeProviderError(this.name, response.status, errMsg);
                    if (response.status === 429) {
                        normalizedError.rateLimit = extractRateLimitDiagnostics(response);
                    }
                    throw normalizedError;
                }

                const data = await response.json();
                const content = data?.choices?.[0]?.message?.content;

                if (!content || typeof content !== "string") {
                    throw new ApiError(
                        502,
                        `${this.name} returned an empty or invalid response.`,
                        "AI_EMPTY_RESPONSE"
                    );
                }

                const latencyMs = Date.now() - startedAt;
                const usage = data.usage || null;
                telemetryTracker.record({
                    provider: this.name,
                    model: data.model || model,
                    latencyMs,
                    success: true,
                    usage,
                    fallbackUsed: Boolean(options.isFallback)
                });

                return {
                    content: content.trim(),
                    provider: this.name,
                    model: data.model || model,
                    usage,
                    latencyMs
                };
            } catch (error) {
                lastError = error;
                if (error instanceof ApiError && (error.code === "REQUEST_CANCELLED" || error.code === "AI_AUTH_ERROR" || error.code === "AI_BAD_REQUEST")) {
                    break;
                }
                if (attempt < this.maxRetries) {
                    await sleep(350 * (attempt + 1));
                    continue;
                }
            }
        }

        telemetryTracker.record({
            provider: this.name,
            model,
            latencyMs: Date.now() - startedAt,
            success: false,
            fallbackUsed: Boolean(options.isFallback)
        });

        throw lastError || new ApiError(502, `Unable to complete request with ${this.name}.`, "AI_PROVIDER_ERROR");
    }

    async streamChatCompletion(messages, options = {}) {
        if (!this.isConfigured()) {
            throw new ApiError(
                503,
                `${this.name} AI provider is not configured.`,
                "AI_PROVIDER_NOT_CONFIGURED"
            );
        }

        const model = options.model || this.defaultModel;
        const temperature = options.temperature ?? 0.2;
        const maxTokens = options.maxTokens ?? 1800;
        const onToken = typeof options.onToken === "function" ? options.onToken : () => {};
        const startedAt = Date.now();

        const response = await this._fetchWithTimeout(
            `${this.baseURL}/chat/completions`,
            {
                method: "POST",
                headers: this._buildHeaders({ Accept: "text/event-stream" }),
                body: JSON.stringify({
                    model,
                    messages,
                    temperature,
                    max_tokens: maxTokens,
                    stream: true
                })
            },
            options.signal
        );

        if (!response.ok) {
            const errBody = await response.json().catch(() => ({}));
            const errMsg = errBody?.error?.message || `HTTP ${response.status}`;
            telemetryTracker.record({
                provider: this.name,
                model,
                latencyMs: Date.now() - startedAt,
                success: false,
                fallbackUsed: Boolean(options.isFallback)
            });
            const normalizedError = normalizeProviderError(this.name, response.status, errMsg);
            if (response.status === 429) {
                normalizedError.rateLimit = extractRateLimitDiagnostics(response);
            }
            throw normalizedError;
        }

        if (!response.body) {
            throw new ApiError(502, `${this.name} did not return a response stream.`, "AI_STREAM_UNAVAILABLE");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let fullText = "";
        let resolvedModel = model;
        let usage = null;

        try {
            while (true) {
                if (options.signal?.aborted) {
                    await reader.cancel().catch(() => {});
                    throw new ApiError(499, "Stream cancelled by client", "REQUEST_CANCELLED");
                }

                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || "";

                for (const rawLine of lines) {
                    const line = rawLine.trim();
                    if (!line || line.startsWith(":")) continue;
                    if (!line.startsWith("data:")) continue;

                    const payload = line.slice(5).trim();
                    if (payload === "[DONE]") {
                        continue;
                    }

                    try {
                        const parsed = JSON.parse(payload);
                        if (parsed.model) resolvedModel = parsed.model;
                        if (parsed.usage) usage = parsed.usage;
                        if (parsed.x_groq?.usage) usage = parsed.x_groq.usage;

                        const delta = parsed?.choices?.[0]?.delta?.content;
                        if (typeof delta === "string" && delta.length > 0) {
                            fullText += delta;
                            onToken(delta);
                        }
                    } catch {
                        // Ignore partial/malformed SSE JSON frames gracefully
                    }
                }
            }
        } catch (err) {
            telemetryTracker.record({
                provider: this.name,
                model: resolvedModel,
                latencyMs: Date.now() - startedAt,
                success: false,
                fallbackUsed: Boolean(options.isFallback)
            });
            if (err instanceof ApiError) throw err;
            if (options.signal?.aborted || err?.name === "AbortError") {
                throw new ApiError(499, "Stream cancelled by client", "REQUEST_CANCELLED");
            }
            throw normalizeProviderError(this.name, null, err?.message, err?.code);
        } finally {
            reader.releaseLock();
        }

        if (!fullText.trim()) {
            telemetryTracker.record({
                provider: this.name,
                model: resolvedModel,
                latencyMs: Date.now() - startedAt,
                success: false,
                fallbackUsed: Boolean(options.isFallback)
            });
            throw new ApiError(502, `${this.name} returned an empty streamed response.`, "AI_EMPTY_RESPONSE");
        }

        const latencyMs = Date.now() - startedAt;
        telemetryTracker.record({
            provider: this.name,
            model: resolvedModel,
            latencyMs,
            success: true,
            usage,
            fallbackUsed: Boolean(options.isFallback)
        });

        return {
            content: fullText.trim(),
            provider: this.name,
            model: resolvedModel,
            usage,
            latencyMs
        };
    }

    async createEmbeddings(texts, options = {}) {
        if (!this.isConfigured()) {
            throw new ApiError(503, `${this.name} embedding provider is not configured.`, "EMBEDDING_NOT_CONFIGURED");
        }
        const model = options.model;
        const response = await this._fetchWithTimeout(
            `${this.baseURL}/embeddings`,
            {
                method: "POST",
                headers: this._buildHeaders(),
                body: JSON.stringify({
                    model,
                    input: texts
                })
            },
            options.signal
        );

        if (!response.ok) {
            const errBody = await response.json().catch(() => ({}));
            throw normalizeProviderError(this.name, response.status, errBody?.error?.message);
        }

        const data = await response.json();
        if (!Array.isArray(data?.data) || data.data.length === 0) {
            throw new ApiError(502, `${this.name} returned an empty or malformed embedding response.`, "AI_EMPTY_RESPONSE");
        }

        const sorted = [...data.data].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0));
        const vectors = sorted.map((item) => item?.embedding);
        const expectedDim = Array.isArray(vectors[0]) ? vectors[0].length : 0;

        if (
            expectedDim === 0 ||
            vectors.some((vec) => !Array.isArray(vec) || vec.length !== expectedDim || !vec.every(Number.isFinite))
        ) {
            throw new ApiError(502, `${this.name} returned invalid embedding vectors or mismatched dimensions.`, "AI_EMPTY_RESPONSE");
        }

        return vectors;
    }

    async transcribeAudio({ buffer, mimeType = "audio/webm", filename = "audio.webm", model, language, prompt, signal }) {
        if (!this.isConfigured()) {
            throw new ApiError(503, `${this.name} speech transcription is not configured.`, "STT_NOT_CONFIGURED");
        }

        const formData = new FormData();
        const blob = new Blob([buffer], { type: mimeType });
        formData.append("file", blob, filename);
        formData.append("model", model);
        if (language && language !== "auto") {
            formData.append("language", language === "hinglish" ? "hi" : "en");
        }
        if (prompt) {
            formData.append("prompt", prompt);
        }

        const headers = {};
        if (this.apiKey) {
            headers.Authorization = `Bearer ${this.apiKey}`;
        }

        const response = await this._fetchWithTimeout(
            `${this.baseURL}/audio/transcriptions`,
            {
                method: "POST",
                headers,
                body: formData
            },
            signal
        );

        if (!response.ok) {
            const errBody = await response.json().catch(() => ({}));
            throw normalizeProviderError(this.name, response.status, errBody?.error?.message);
        }

        const data = await response.json();
        return {
            text: String(data?.text || "").trim(),
            provider: this.name,
            model
        };
    }
}

module.exports = {
    OpenAICompatibleAdapter,
    extractRateLimitDiagnostics
};
