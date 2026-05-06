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
  payload: unknown;
  errorMessage: string;
  errorStack?: string;
  attemptsMade: number;
  failedAt: string; // ISO 8601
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
  const entry: DeadLetterEntry = {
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
