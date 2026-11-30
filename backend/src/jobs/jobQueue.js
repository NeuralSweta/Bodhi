const { logger } = require("../utils/logger");

/**
 * In-process background job queue for MVP.
 * Designed around a narrow enqueue/registerProcessor contract so Redis + BullMQ
 * can replace this module later without changing controllers or services.
 */
class InProcessJobQueue {
    constructor({ concurrency = 2 } = {}) {
        this.concurrency = concurrency;
        this.pending = [];
        this.activeCount = 0;
        this.activeKeys = new Set();
        this.processor = null;
    }

    registerProcessor(fn) {
        this.processor = fn;
    }

    enqueue(payload) {
        if (!this.processor) {
            throw new Error("Analysis job processor is not registered");
        }

        const dedupeKey = String(payload.repositoryId);
        if (this.activeKeys.has(dedupeKey)) {
            return { enqueued: false, reason: "already_queued_or_running" };
        }

        this.activeKeys.add(dedupeKey);
        this.pending.push({ payload, dedupeKey });
        setImmediate(() => this._drain());
        return { enqueued: true };
    }

    _drain() {
        while (this.activeCount < this.concurrency && this.pending.length > 0) {
            const item = this.pending.shift();
            this.activeCount += 1;

            Promise.resolve(this.processor(item.payload))
                .catch((err) => {
                    logger.error("Unhandled error in background analysis job", {
                        jobId: item.payload?.jobId,
                        message: err?.message
                    });
                })
                .finally(() => {
                    this.activeCount -= 1;
                    this.activeKeys.delete(item.dedupeKey);
                    setImmediate(() => this._drain());
                });
        }
    }

    getStats() {
        return {
            mode: "in-process",
            active: this.activeCount,
            queued: this.pending.length
        };
    }
}

module.exports = new InProcessJobQueue({ concurrency: 2 });
