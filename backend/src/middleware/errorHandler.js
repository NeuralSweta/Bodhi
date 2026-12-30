const ApiError = require("../utils/ApiError");
const { logger, sanitizeMessage } = require("../utils/logger");

const notFoundHandler = (req, _res, next) => {
    next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`, "ROUTE_NOT_FOUND"));
};

const normalizeError = (err) => {
    if (err instanceof ApiError) {
        return err;
    }

    if (err && err.type === "entity.parse.failed") {
        return new ApiError(400, "Malformed JSON request body", "INVALID_JSON");
    }

    if (err && err.name === "CastError") {
        return new ApiError(400, `Invalid identifier for ${err.path || "resource"}`, "INVALID_ID");
    }

    if (err && err.name === "ValidationError") {
        const details = Object.values(err.errors || {}).map((item) => ({
            path: item.path,
            message: item.message
        }));
        return new ApiError(400, "Database validation failed", "DB_VALIDATION_ERROR", details);
    }

    if (err && err.code === 11000) {
        return new ApiError(409, "Resource already exists", "DUPLICATE_RESOURCE");
    }

    const statusCode = err?.statusCode && Number.isInteger(err.statusCode) ? err.statusCode : 500;
    const message = statusCode >= 500
        ? "Internal server error"
        : sanitizeMessage(err?.message || "Request failed");

    return new ApiError(statusCode, message, err?.code || "INTERNAL_ERROR");
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, _next) => {
    const apiError = normalizeError(err);

    if (apiError.statusCode >= 500) {
        logger.error(`${req.method} ${req.originalUrl} -> ${apiError.statusCode}`, {
            requestId: req.requestId || null,
            code: apiError.code,
            message: err?.message
        });
    }

    const payload = {
        success: false,
        error: {
            code: apiError.code,
            message: apiError.message,
            ...(req.requestId ? { requestId: req.requestId } : {})
        }
    };

    if (apiError.details) {
        payload.error.details = apiError.details;
    }

    return res.status(apiError.statusCode).json(payload);
};

module.exports = {
    notFoundHandler,
    errorHandler
};
