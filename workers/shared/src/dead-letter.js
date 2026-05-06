"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEAD_LETTER_QUEUE_NAME = void 0;
exports.sendToDeadLetter = sendToDeadLetter;
const logger_1 = require("./logger");
const metrics_1 = require("./metrics");
exports.DEAD_LETTER_QUEUE_NAME = 'dead-letter';
const DEAD_LETTER_RETENTION_SECONDS = 30 * 24 * 60 * 60;
const logger = (0, logger_1.createLogger)('dead-letter');
async function sendToDeadLetter(dlq, job, error, queueName) {
    const entry = {
        originalQueue: queueName,
        originalJobId: String(job.id ?? ''),
        payload: job.data,
        errorMessage: error.message,
        errorStack: error.stack,
        attemptsMade: job.attemptsMade,
        failedAt: new Date().toISOString(),
    };
    const dlqJobId = `dlq-${queueName}-${String(job.id ?? '')}-${Date.now()}`;
    try {
        await dlq.add('dead-letter-entry', entry, {
            jobId: dlqJobId,
            removeOnComplete: false,
            removeOnFail: { age: DEAD_LETTER_RETENTION_SECONDS },
            attempts: 1,
        });
        metrics_1.metrics.increment('dead_letter_total', { queue: queueName });
        logger.warn('Job moved to dead-letter queue', {
            originalQueue: queueName,
            originalJobId: entry.originalJobId,
            dlqJobId,
            attemptsMade: entry.attemptsMade,
            error: error.message,
        });
    }
    catch (dlqError) {
        metrics_1.metrics.increment('dead_letter_enqueue_failed_total', { queue: queueName });
        logger.error('Failed to enqueue job into dead-letter queue', {
            originalQueue: queueName,
            originalJobId: entry.originalJobId,
            dlqError: dlqError instanceof Error ? dlqError.message : String(dlqError),
        });
    }
}
//# sourceMappingURL=dead-letter.js.map