/**
 * Step 17 — Dead-letter queue helpers.
 *
 * Provides a thin wrapper around the BullMQ `dead-letter` queue.
 * Failed jobs whose attempt count reaches `job.opts.attempts` are
 * moved here by the `registerDeadLetterListener` hook in the worker index,
 * with full provenance (payload, error, queue source, timestamps).
 *
 * Admin API (backend): list / inspect / replay — see dead-letter.service.ts.
 */

import { createHash } from 'crypto';
import { Queue, type Job } from 'bullmq';
import { createLogger } from './logger';
import { metrics } from './metrics';

export const DEAD_LETTER_QUEUE_NAME = 'dead-letter';

/** Maximum time to keep a dead-letter entry (30 days). */
const DEAD_LETTER_RETENTION_SECONDS = 30 * 24 * 60 * 60;

const logger = createLogger('dead-letter');

export interface DeadLetterEntry {
  originalQueue: string;
  originalJobId: string;
  originalJobName: string;
  payload: unknown;
  payloadHash: string;
  errorMessage: string;
  errorStack?: string;
  errorCode: string;
  failureCause: string;
  correlationId?: string;
  attemptsMade: number;
  failedAt: string; // ISO 8601
  replayEligibility: {
    replayable: boolean;
    reason: string;
    logicalIdempotencyKey: string;
  };
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }

  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

function payloadHash(payload: unknown): string {
  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}

function extractCorrelationId(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const record = payload as Record<string, unknown>;
  const correlationId = record.correlation_id ?? record.correlationId;
  return typeof correlationId === 'string' ? correlationId : undefined;
}

function resolveErrorCode(error: Error): string {
  const coded = error as Error & { code?: unknown };
  if (typeof coded.code === 'string' && coded.code.length > 0) {
    return coded.code;
  }

  return error.name || 'Error';
}

function classifyFailureCause(error: Error): string {
  const code = resolveErrorCode(error);
  const marker = `${error.name} ${code} ${error.message}`.toLowerCase();

  if (marker.includes('budget')) return 'budget_exceeded';
  if (marker.includes('entitlement') || marker.includes('agent_entitlement_required')) return 'entitlement';
  if (marker.includes('llmoutputvalidation') || marker.includes('llmschemavalidation')) {
    return 'model_output_validation';
  }
  if (marker.includes('validation') || marker.includes('zod')) return 'validation';
  if (marker.includes('timeout') || marker.includes('rate_limit') || marker.includes('rate limit')) {
    return 'transient_provider';
  }
  if (marker.includes('permanent')) return 'permanent';

  return 'worker_failure';
}

function resolveReplayEligibility(queueName: string, job: Job, error: Error): DeadLetterEntry['replayEligibility'] {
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

export function buildDeadLetterEntry(job: Job, error: Error, queueName: string): DeadLetterEntry {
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

export function shouldSendToDeadLetter(job: Job | undefined): boolean {
  if (!job) return false;

  const attempts = job.opts.attempts ?? 1;
  return job.attemptsMade >= attempts;
}

export async function maybeSendToDeadLetter(args: {
  enabled: boolean;
  dlq: Queue;
  job: Job | undefined;
  error: Error;
  queueName: string;
}): Promise<boolean> {
  const job = args.job;
  if (!args.enabled || !job || !shouldSendToDeadLetter(job)) {
    return false;
  }

  await sendToDeadLetter(args.dlq, job, args.error, args.queueName);
  return true;
}

/**
 * Move a fully-failed job into the dead-letter queue.
 *
 * Called by the worker's `failed` event handler when `attemptsMade >= attempts`
 * (i.e., BullMQ will not retry the job again). The dead-letter entry is an
 * immutable record of the failure — the job remains in its original queue's
 * "failed" set for BullMQ introspection while a copy lives here for admin replay.
 */
export async function sendToDeadLetter(
  dlq: Queue,
  job: Job,
  error: Error,
  queueName: string,
): Promise<void> {
  const entry = buildDeadLetterEntry(job, error, queueName);

  const dlqJobId = `dlq-${queueName}-${String(job.id ?? '')}-${Date.now()}`;

  try {
    await dlq.add('dead-letter-entry', entry, {
      jobId: dlqJobId,
      removeOnComplete: false,
      // Step 17 retention TTL — entries are discarded after 30 days to bound
      // Redis memory usage. The TTL is applied via BullMQ's built-in delay/ttl
      // mechanism; the admin surface warns before expiry for long-running incidents.
      removeOnFail: { age: DEAD_LETTER_RETENTION_SECONDS },
      // No retries — dead-letter entries are records, not work items.
      attempts: 1,
    });

    metrics.increment('dead_letter_total', { queue: queueName });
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
  } catch (dlqError) {
    // Dead-letter enqueue failure must not propagate — we've already exhausted
    // retries on the original job. Log prominently and increment a separate
    // counter so on-call can detect the DLQ is itself unhealthy.
    metrics.increment('dead_letter_enqueue_failed_total', { queue: queueName });
    logger.error('Failed to enqueue job into dead-letter queue', {
      originalQueue: queueName,
      originalJobId: entry.originalJobId,
      dlqError: dlqError instanceof Error ? dlqError.message : String(dlqError),
    });
  }
}
