const mongoose = require("mongoose");
const env = require("../config/env");
const { logger } = require("../utils/logger");

const READY_STATE_MAP = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting"
};

let listenersRegistered = false;

const registerListeners = () => {
    if (listenersRegistered) {
        return;
    }
    listenersRegistered = true;

    mongoose.connection.on("connected", () => {
        logger.info("MongoDB connected");
    });

    mongoose.connection.on("error", (err) => {
        logger.error("MongoDB connection error", { message: err.message });
    });

    mongoose.connection.on("disconnected", () => {
        logger.warn("MongoDB disconnected");
    });
};

const connectDatabase = async () => {
    if (!env.isMongoConfigured) {
        logger.warn("MONGODB_URI is not configured; database-backed endpoints will report unavailable until configured in backend/.env");
        return false;
    }

    if (mongoose.connection.readyState === 1) {
        return true;
    }

    registerListeners();

    await mongoose.connect(env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000
    });

    return true;
};

const disconnectDatabase = async () => {
    if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
    }
};

const getDatabaseStatus = () => {
    if (!env.isMongoConfigured) {
        return "not_configured";
    }
    return READY_STATE_MAP[mongoose.connection.readyState] || "unknown";
};

const isDatabaseReady = () => mongoose.connection.readyState === 1;

module.exports = {
    connectDatabase,
    disconnectDatabase,
    getDatabaseStatus,
    isDatabaseReady
};
