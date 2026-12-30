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

/**
 * Drops legacy non-versioned unique indexes before syncing snapshot-scoped unique indexes,
 * allowing versioned zero-downtime re-indexing across existing deployments.
 */
const ensureSnapshotIndexes = async () => {
    if (mongoose.connection.readyState !== 1) return;

    const dropLegacyIndex = async (collectionName, legacyIndexName) => {
        try {
            const collection = mongoose.connection.db.collection(collectionName);
            const indexes = await collection.indexes();
            if (indexes.some((idx) => idx.name === legacyIndexName)) {
                await collection.dropIndex(legacyIndexName);
                logger.info(`Dropped legacy unique index ${legacyIndexName} on ${collectionName}`);
            }
        } catch (err) {
            if (err?.codeName !== "NamespaceNotFound" && err?.code !== 26) {
                logger.error(`Failed to inspect/drop legacy index ${legacyIndexName} on ${collectionName}`, {
                    message: err?.message
                });
                throw err;
            }
        }
    };

    await dropLegacyIndex("repository_files", "repositoryId_1_path_1");
    await dropLegacyIndex("code_chunks", "repositoryId_1_fileId_1_chunkIndex_1");

    try {
        const RepositoryFile = require("../models/RepositoryFile");
        const CodeChunk = require("../models/CodeChunk");
        const CodeSymbol = require("../models/CodeSymbol");
        const CodeRelationship = require("../models/CodeRelationship");
        await Promise.all([
            RepositoryFile.syncIndexes(),
            CodeChunk.syncIndexes(),
            CodeSymbol.syncIndexes(),
            CodeRelationship.syncIndexes()
        ]);
    } catch (err) {
        logger.error("Snapshot index synchronization failed", { message: err?.message });
        throw err;
    }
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

    await ensureSnapshotIndexes();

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
    ensureSnapshotIndexes,
    getDatabaseStatus,
    isDatabaseReady
};
