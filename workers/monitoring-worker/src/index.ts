import { resolve } from 'path';

import { Queue, Worker } from 'bullmq';
import { config } from 'dotenv';

// Load .env from root directory (two levels up from workers/monitoring-worker/src)
config({ path: resolve(process.cwd(), '../../.env') });

import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { DEAD_LETTER_QUEUE_NAME } from '../../shared/src/dead-letter';
import { FLAGS } from '../../shared/src/feature-flags';
import { createLogger } from '../../shared/src/logger';
import { createConnection } from '../../shared/src/redis';
import { registerWorkerFailureListener } from '../../shared/src/worker-failure-listener';

import { processMonitoringScrape, closeDefaultDeps } from './processors/monitoring.processor';

const logger = createLogger('monitoring-worker');
const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

const worker = new Worker(
  QUEUE_NAMES.MONITORING_SCRAPE,
  async (job) => {
    logger.info('Processing monitoring scrape job', { jobId: job.id });
    return processMonitoringScrape(job);
  },
  {
    connection,
    concurrency: 2,
  },
);

worker.on('completed', (job) => {
  logger.info('Monitoring scrape job completed', { jobId: job.id });
});

registerWorkerFailureListener({
  worker,
  enabled: FLAGS.DEAD_LETTER,
  dlq: deadLetterQueue,
  queueName: QUEUE_NAMES.MONITORING_SCRAPE,
  logFailure: (job, err) => {
    logger.error('Monitoring scrape job failed', { jobId: job?.id, error: err.message });
  },
});

worker.on('error', (err) => {
  logger.error('Monitoring worker error', { error: err.message });
});

let shuttingDown = false;

// Guarded shutdown: drain the in-flight scrape, then release the worker lock,
// dead-letter queue, the processor's default resources (Prisma + queues), and
// the Redis connection so a container stop/deploy never leaks connections.
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down monitoring worker', { signal });

  try {
    await worker.close();
    await closeDefaultDeps();
    await deadLetterQueue.close();
    await connection.quit();
  } catch (error) {
    logger.error('Error during monitoring worker shutdown', {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

logger.info('Monitoring worker started', { queue: QUEUE_NAMES.MONITORING_SCRAPE });
