const crypto = require("crypto");
const os = require("os");
const env = require("../config/env");
const { logger } = require("../utils/logger");

/**
 * In-process background job queue (single-instance MVP).
 * Propagates AbortSignal on timeouts, cancellation, and graceful shutdown.
 * Note: single-instance in-memory queue; multi-instance durability requires an external broker.
 */
class InProcessJobQueue {
    constructor({ concurrency = env.ANALYSIS_CONCURRENCY, jobTimeoutMs = env.JOB_TIMEOUT_MS } = {}) {
        this.concurrency = concurrency;
        this.jobTimeoutMs = jobTimeoutMs;
        this.workerId = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
        this.pending = [];
        this.activeCount = 0;
        this.activeKeys = new Set();
        this.activeControllers = new Map();
        this.processor = null;
        this.shuttingDown = false;
    }

    registerProcessor(fn) {
        this.processor = fn;
    }

    enqueue(payload) {
        if (!this.processor) {
            throw new Error("Analysis job processor is not registered");
        }
        if (this.shuttingDown) {
            return { enqueued: false, reason: "queue_shutting_down" };
        }

        const dedupeKey = String(payload.repositoryId);
        if (this.activeKeys.has(dedupeKey)) {
            return { enqueued: false, reason: "already_queued_or_running" };
        }

        this.activeKeys.add(dedupeKey);
        this.pending.push({ payload, dedupeKey });
        setImmediate(() => this._drain());
        return { enqueued: true, workerId: this.workerId };
    }

    cancel(repositoryId, reason = "Cancelled by request") {
        const dedupeKey = String(repositoryId);
        const pendingIdx = this.pending.findIndex((item) => item.dedupeKey === dedupeKey);
        if (pendingIdx !== -1) {
            this.pending.splice(pendingIdx, 1);
            this.activeKeys.delete(dedupeKey);
            return { cancelled: true, state: "removed_from_pending" };
        }

        const controller = this.activeControllers.get(dedupeKey);
        if (controller) {
            controller.abort(new Error(reason));
            return { cancelled: true, state: "abort_signalled" };
        }

        return { cancelled: false, state: "not_found" };
    }

    async shutdown() {
        this.shuttingDown = true;
        this.pending = [];
        for (const [key, controller] of this.activeControllers.entries()) {
            controller.abort(new Error("Server shutting down"));
            this.activeKeys.delete(key);
        }
    }

    _drain() {
        if (this.shuttingDown) return;

        while (this.activeCount < this.concurrency && this.pending.length > 0) {
            const item = this.pending.shift();
            this.activeCount += 1;

            const controller = new AbortController();
            this.activeControllers.set(item.dedupeKey, controller);

            let timedOut = false;
            const timeoutId = setTimeout(() => {
                timedOut = true;
                controller.abort(new Error(`Analysis job exceeded timeout (${this.jobTimeoutMs}ms)`));
            }, this.jobTimeoutMs);

            Promise.resolve(
                this.processor(item.payload, {
                    signal: controller.signal,
                    workerId: this.workerId
                })
            )
                .catch((err) => {
                    logger.error("Unhandled error in background analysis job", {
                        jobId: item.payload?.jobId,
                        timedOut,
                        message: err?.message
                    });
                })
                .finally(() => {
                    clearTimeout(timeoutId);
                    this.activeControllers.delete(item.dedupeKey);
                    this.activeCount -= 1;
                    this.activeKeys.delete(item.dedupeKey);
                    if (!this.shuttingDown) {
                        setImmediate(() => this._drain());
                    }
                });
        }
    }

    getStats() {
        return {
            mode: "in-process",
            singleInstanceOnly: true,
            workerId: this.workerId,
            concurrency: this.concurrency,
            active: this.activeCount,
            queued: this.pending.length
        };
    }
}

module.exports = new InProcessJobQueue({
    concurrency: env.ANALYSIS_CONCURRENCY,
    jobTimeoutMs: env.JOB_TIMEOUT_MS
});
module.exports.InProcessJobQueue = InProcessJobQueue;
