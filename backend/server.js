const env = require("./src/config/env");
const { connectDatabase, disconnectDatabase } = require("./src/config/db");
const { logger } = require("./src/utils/logger");
const app = require("./src/app");

// Ensure background job processor is registered on boot
require("./src/modules/analysis/analysis.service");

const startServer = async () => {
    try {
        await connectDatabase();
    } catch (error) {
        logger.error("Initial MongoDB connection failed; starting HTTP server with DB unavailable", {
            message: error.message
        });
    }

    const server = app.listen(env.PORT, () => {
        logger.info(`Bodhi server is running on port ${env.PORT} (${env.NODE_ENV})`);
    });

    const shutdown = async (signal) => {
        logger.info(`Received ${signal}, shutting down gracefully`);
        server.close(async () => {
            await disconnectDatabase();
            process.exit(0);
        });
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
};

startServer();
