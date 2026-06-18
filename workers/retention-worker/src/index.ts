import { config } from 'dotenv';

import { resolve } from 'path';


config({ path: resolve(__dirname, '../../.env') });
if (!process.env.DATABASE_URL) {
  config({ path: resolve(__dirname, '../../../.env') });
}

import {
  DEAD_LETTER_QUEUE_NAME,
  maybeSendToDeadLetter,
} from '@workers/shared/dead-letter';
import {
  disconnectWorkerDependencies,
  getWorkerRedisConnection,
} from '@workers/shared/dependencies';
import { FLAGS } from '@workers/shared/feature-flags';
import { startWorkerHealthServer } from '@workers/shared/health-server';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { Queue, Worker } from 'bullmq';

import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';

import {
  processRetentionCleanup,
  closeRetentionResources,
} from './processors/retention.processor';

const connection = getWorkerRedisConnection();
const logger = createLogger('retention-worker');
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

const worker = new Worker(
  QUEUE_NAMES.RETENTION_CLEANUP,
  async (job) => {
    logger.info('Processing retention job', {
      jobId: String(job.id ?? ''),
      mode: job.data?.mode,
    });
    return await processRetentionCleanup(job);
  },
  {
    connection,
    concurrency: 1,
  },
);

worker.on('completed', (job) => {
  const durationSeconds = Math.max((Date.now() - job.timestamp) / 1000, 0);
  metrics.observe('queue_job_duration_seconds', durationSeconds, {
    queue_name: QUEUE_NAMES.RETENTION_CLEANUP,
    status: 'success',
  });
  logger.info('Retention job completed', {
    jobId: String(job.id ?? ''),
    durationSeconds,
    attemptsMade: job.attemptsMade,
  });
});

worker.on('failed', (job, err) => {
  metrics.increment('queue_job_failed_total', {
    queue_name: QUEUE_NAMES.RETENTION_CLEANUP,
  });
  void maybeSendToDeadLetter({
    enabled: FLAGS.DEAD_LETTER,
    dlq: deadLetterQueue,
    job,
    error: err,
    queueName: QUEUE_NAMES.RETENTION_CLEANUP,
  });
  logger.error('Retention job failed', {
    jobId: String(job?.id ?? ''),
    attemptsMade: job?.attemptsMade ?? 0,
    error: err,
  });
});

worker.on('error', (err) => {
  logger.error('Retention worker error', { error: err });
});

const healthServer = startWorkerHealthServer({
  port: parseInt(process.env.RETENTION_WORKER_HEALTH_PORT || '9107', 10),
  workers: [worker],
  logger,
});

let shuttingDown = false;

// Guarded so a second signal cannot double-close. Closes the processor's own
// Prisma client (created at module load, separate from the shared worker
// dependencies) in addition to the shared Redis/Prisma, so nothing leaks.
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Graceful shutdown started', { signal });
  try {
    await worker.close();
    await deadLetterQueue.close();
    await new Promise<void>((resolveServer) => healthServer.close(() => resolveServer()));
    await closeRetentionResources();
    await disconnectWorkerDependencies();
    logger.info('Graceful shutdown complete');
  } catch (error) {
    logger.error('Error during retention worker shutdown', {
      error: error instanceof Error ? error : new Error(String(error)),
    });
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

logger.info('Retention worker started', { queueName: QUEUE_NAMES.RETENTION_CLEANUP });
