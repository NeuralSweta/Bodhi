
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const env = require("./config/env");
const { getDatabaseStatus, isDatabaseReady } = require("./config/db");
const jobQueue = require("./jobs/jobQueue");
const legacyRepositoryRoutes = require("../routes/repositoryRoutes");
const v1RepositoryRoutes = require("./modules/repositories/repository.routes");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");
const { requireApiAuth } = require("./middleware/requireApiAuth");

const app = express();

app.disable("x-powered-by");
if (env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
}

app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    next();
});

app.use((req, res, next) => {
    const incomingId = req.headers["x-request-id"];
    const requestId = typeof incomingId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
});

app.use(
    cors({
        origin: env.corsOrigins,
        credentials: true
    })
);

app.use(express.json({ limit: "1mb" }));

// Identify only repository and analysis-job status polling requests.
const isPollingRequest = (req) => {
    if (req.method !== "GET") return false;

    const pathname = req.originalUrl.split("?")[0];

    return (
        /^\/api\/v1\/repositories\/[a-fA-F0-9]{24}\/?$/.test(pathname) ||
        /^\/api\/v1\/repositories\/[a-fA-F0-9]{24}\/jobs\/[a-fA-F0-9]{24}\/?$/.test(pathname)
    );
};

// Dedicated limiter for frequently repeated polling requests.
const pollingLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === "test",
    message: {
        success: false,
        error: {
            code: "POLLING_RATE_LIMIT_EXCEEDED",
            message: "Too many status requests. Please wait before trying again."
        }
    }
});

// General API limiter. Polling requests are excluded.
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 150,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => env.NODE_ENV === "test" || isPollingRequest(req),
    message: {
        success: false,
        error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many requests, please try again later."
        }
    }
});

// Apply the dedicated limiter to polling requests.
app.use((req, res, next) => {
    if (isPollingRequest(req)) {
        return pollingLimiter(req, res, next);
    }

    return next();
});

// Apply the general limiter to all other API requests.
app.use("/api", apiLimiter);

// Dedicated limiter for expensive AI Mentor, analysis, and diff-review POST operations.
const expensiveLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: env.AI_RATE_LIMIT_PER_MIN,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === "test",
    message: {
        success: false,
        error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many AI or analysis requests. Please wait a minute before retrying."
        }
    }
});

const isExpensiveRequest = (req) => {
    if (req.method !== "POST") return false;
    const pathname = req.originalUrl.split("?")[0];
    return (
        /\/mentor\/(?:chat|stream|transcribe)\/?$/.test(pathname) ||
        /\/analyze\/?$/.test(pathname) ||
        /\/change-review\/?$/.test(pathname)
    );
};

app.use((req, res, next) => {
    if (isExpensiveRequest(req)) {
        return expensiveLimiter(req, res, next);
    }
    return next();
});

app.get("/api/v1/health", (_req, res) => {
    const dbStatus = getDatabaseStatus();
    res.status(200).json({
        success: true,
        data: {
            status: "ok",
            server: "ok",
            apiVersion: "v1",
            database: dbStatus,
            databaseReady: isDatabaseReady(),
            queue: jobQueue.getStats(),
            ai: {
                configured: env.isAnyAIConfigured,
                provider: env.AI_PROVIDER
            },
            uptimeSeconds: Math.floor(process.uptime())
        }
    });
});

// Preserve existing legacy synchronous endpoint (protected when BODHI_API_KEY is set).
app.use("/api/repository", requireApiAuth, legacyRepositoryRoutes);

// Versioned modular API v1 (protected when BODHI_API_KEY is set).
app.use("/api/v1/repositories", requireApiAuth, v1RepositoryRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
