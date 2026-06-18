import { resolve } from 'path';

import { Queue, Worker } from 'bullmq';
import { config } from 'dotenv';

// Root .env is the single source of config; loaded relative to the worker's
// own directory (workers/digest-worker) so `npm run dev` from the package root
// resolves it the same way as the monorepo dev scripts.
config({ path: resolve(process.cwd(), '../../.env') });

import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { DEAD_LETTER_QUEUE_NAME } from '../../shared/src/dead-letter';
import { FLAGS } from '../../shared/src/feature-flags';
import { createLogger } from '../../shared/src/logger';
import { createConnection } from '../../shared/src/redis';
import { registerWorkerFailureListener } from '../../shared/src/worker-failure-listener';

import { processWeeklyDigest, closeDefaultDeps } from './processors/digest.processor';

const logger = createLogger('digest-worker');
const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

const worker = new Worker(
  QUEUE_NAMES.DIGESTS_WEEKLY,
  async (job) => {
    logger.info('Processing weekly digest job', { jobId: job.id });
    return processWeeklyDigest(job);
  },
  {
    connection,
    // Weekly digest is a single fan-out job; serial processing keeps memory and
    // DB load bounded and avoids concurrent runs racing on the same email jobIds.
    concurrency: 1,
  },
);

worker.on('completed', (job) => {
  logger.info('Weekly digest job completed', { jobId: job.id });
});

registerWorkerFailureListener({
  worker,
  enabled: FLAGS.DEAD_LETTER,
  dlq: deadLetterQueue,
  queueName: QUEUE_NAMES.DIGESTS_WEEKLY,
  logFailure: (job, err) => {
    logger.error('Weekly digest job failed', { jobId: job?.id, error: err.message });
  },
});

worker.on('error', (err) => {
  logger.error('Digest worker error', { error: err.message });
});

let shuttingDown = false;

// Graceful shutdown: stop accepting jobs, let the in-flight job finish, then
// release every external resource (worker lock, Prisma, email Queue, Redis) so
// SIGTERM/SIGINT (container stop, deploy) never leaks connections (W4).
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down digest worker', { signal });

  try {
    await worker.close();
    await closeDefaultDeps();
    await deadLetterQueue.close();
    await connection.quit();
  } catch (error) {
    logger.error('Error during digest worker shutdown', {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

logger.info('Digest worker started', { queue: QUEUE_NAMES.DIGESTS_WEEKLY });
