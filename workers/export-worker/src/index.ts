import './load-env';


import { DEAD_LETTER_QUEUE_NAME } from '@workers/shared/dead-letter';
import { FLAGS } from '@workers/shared/feature-flags';
import { createLogger } from '@workers/shared/logger';
import { createConnection } from '@workers/shared/redis';
import { registerWorkerFailureListener } from '@workers/shared/worker-failure-listener';
import { Queue, Worker } from 'bullmq';

import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';

import {
  processExportGeneration,
  closeDefaultDeps,
} from './processors/export-generation.processor';

const logger = createLogger('export-worker');
const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

const worker = new Worker(
  QUEUE_NAMES.EXPORTS_GENERATION,
  async (job) => {
    logger.info('Processing export job', { jobId: job.id });
    return processExportGeneration(job);
  },
  {
    connection,
    concurrency: 5,
  },
);

worker.on('completed', (job) => {
  logger.info('Export job completed', { jobId: job.id });
});

registerWorkerFailureListener({
  worker,
  enabled: FLAGS.DEAD_LETTER,
  dlq: deadLetterQueue,
  queueName: QUEUE_NAMES.EXPORTS_GENERATION,
  logFailure: (job, err) => {
    logger.error('Export job failed', { jobId: job?.id, error: err.message });
  },
});

worker.on('error', (err) => {
  logger.error('Export worker error', { error: err.message });
});

let shuttingDown = false;

// Graceful shutdown: stop intake, finish the in-flight export, then release the
// worker lock, Prisma client, dead-letter queue, and Redis connection so a
// container stop/deploy never leaks connections or strands a half-done export.
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down export worker', { signal });

  try {
    await worker.close();
    await closeDefaultDeps();
    await deadLetterQueue.close();
    await connection.quit();
  } catch (error) {
    logger.error('Error during export worker shutdown', {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

logger.info('Export worker started', { queue: QUEUE_NAMES.EXPORTS_GENERATION });
