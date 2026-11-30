const express = require("express");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const env = require("./config/env");
const { getDatabaseStatus } = require("./config/db");
const jobQueue = require("./jobs/jobQueue");
const legacyRepositoryRoutes = require("../routes/repositoryRoutes");
const v1RepositoryRoutes = require("./modules/repositories/repository.routes");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");

const app = express();

app.disable("x-powered-by");

app.use(
    cors({
        origin: env.corsOrigins,
        credentials: true
    })
);

app.use(express.json({ limit: "1mb" }));

const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 150,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === "test",
    message: {
        success: false,
        error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many requests, please try again later."
        }
    }
});

app.use("/api", apiLimiter);

app.get("/api/v1/health", (_req, res) => {
    res.status(200).json({
        success: true,
        data: {
            status: "ok",
            apiVersion: "v1",
            database: getDatabaseStatus(),
            queue: jobQueue.getStats(),
            uptimeSeconds: Math.floor(process.uptime())
        }
    });
});

// Preserve existing legacy synchronous endpoint
app.use("/api/repository", legacyRepositoryRoutes);

// Versioned modular API v1
app.use("/api/v1/repositories", v1RepositoryRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
