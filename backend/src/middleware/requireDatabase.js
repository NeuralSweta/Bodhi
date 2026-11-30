const ApiError = require("../utils/ApiError");
const { isDatabaseReady, getDatabaseStatus } = require("../config/db");

const requireDatabase = (_req, _res, next) => {
    if (!isDatabaseReady()) {
        const status = getDatabaseStatus();
        const message =
            status === "not_configured"
                ? "MongoDB is not configured. Set MONGODB_URI in backend/.env to use persisted repository endpoints."
                : `Database is currently ${status}. Please verify your MongoDB Atlas connection.`;
        return next(new ApiError(503, message, "DATABASE_UNAVAILABLE", { databaseStatus: status }));
    }
    return next();
};

module.exports = { requireDatabase };
