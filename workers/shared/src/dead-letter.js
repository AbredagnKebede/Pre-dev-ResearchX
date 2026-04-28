"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEAD_LETTER_QUEUE_NAME = void 0;
exports.buildDeadLetterEntry = buildDeadLetterEntry;
exports.shouldSendToDeadLetter = shouldSendToDeadLetter;
exports.maybeSendToDeadLetter = maybeSendToDeadLetter;
exports.sendToDeadLetter = sendToDeadLetter;
const crypto_1 = require("crypto");
const logger_1 = require("./logger");
const metrics_1 = require("./metrics");
exports.DEAD_LETTER_QUEUE_NAME = 'dead-letter';
const DEAD_LETTER_RETENTION_SECONDS = 30 * 24 * 60 * 60;
const logger = (0, logger_1.createLogger)('dead-letter');
function stableStringify(value) {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((item) => stableStringify(item)).join(',')}]`;
    }
    const record = value;
    return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
        .join(',')}}`;
}
function payloadHash(payload) {
    return (0, crypto_1.createHash)('sha256').update(stableStringify(payload)).digest('hex');
}
function extractCorrelationId(payload) {
    if (!payload || typeof payload !== 'object')
        return undefined;
    const record = payload;
    const correlationId = record.correlation_id ?? record.correlationId;
    return typeof correlationId === 'string' ? correlationId : undefined;
}
function resolveErrorCode(error) {
    const coded = error;
    if (typeof coded.code === 'string' && coded.code.length > 0) {
        return coded.code;
    }
    return error.name || 'Error';
}
function classifyFailureCause(error) {
    const code = resolveErrorCode(error);
    const marker = `${error.name} ${code} ${error.message}`.toLowerCase();
    if (marker.includes('budget'))
        return 'budget_exceeded';
    if (marker.includes('entitlement') || marker.includes('agent_entitlement_required'))
        return 'entitlement';
    if (marker.includes('llmoutputvalidation') || marker.includes('llmschemavalidation')) {
        return 'model_output_validation';
    }
    if (marker.includes('validation') || marker.includes('zod'))
        return 'validation';
    if (marker.includes('timeout') || marker.includes('rate_limit') || marker.includes('rate limit')) {
        return 'transient_provider';
    }
    if (marker.includes('permanent'))
        return 'permanent';
    return 'worker_failure';
}
function resolveReplayEligibility(queueName, job, error) {
    const originalJobId = String(job.id ?? '');
    const logicalIdempotencyKey = `dead-letter-replay:${queueName}:${originalJobId}`;
    const failureCause = classifyFailureCause(error);
    if (['budget_exceeded', 'entitlement', 'permanent', 'validation'].includes(failureCause)) {
        return {
            replayable: false,
            reason: failureCause,
            logicalIdempotencyKey,
        };
    }
    return {
        replayable: true,
        reason: 'eligible_after_operator_review',
        logicalIdempotencyKey,
    };
}
function buildDeadLetterEntry(job, error, queueName) {
    return {
        originalQueue: queueName,
        originalJobId: String(job.id ?? ''),
        originalJobName: job.name,
        payload: job.data,
        payloadHash: payloadHash(job.data),
        errorMessage: error.message,
        errorStack: error.stack,
        errorCode: resolveErrorCode(error),
        failureCause: classifyFailureCause(error),
        correlationId: extractCorrelationId(job.data),
        attemptsMade: job.attemptsMade,
        failedAt: new Date().toISOString(),
        replayEligibility: resolveReplayEligibility(queueName, job, error),
    };
}
function shouldSendToDeadLetter(job) {
    if (!job)
        return false;
    const attempts = job.opts.attempts ?? 1;
    return job.attemptsMade >= attempts;
}
async function maybeSendToDeadLetter(args) {
    const job = args.job;
    if (!args.enabled || !job || !shouldSendToDeadLetter(job)) {
        return false;
    }
    await sendToDeadLetter(args.dlq, job, args.error, args.queueName);
    return true;
}
async function sendToDeadLetter(dlq, job, error, queueName) {
    const entry = buildDeadLetterEntry(job, error, queueName);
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
            payloadHash: entry.payloadHash,
            errorCode: entry.errorCode,
            failureCause: entry.failureCause,
            replayable: entry.replayEligibility.replayable,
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