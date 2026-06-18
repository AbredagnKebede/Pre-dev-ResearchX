import { resolve } from 'path';

import { Queue, Worker } from 'bullmq';
import { config } from 'dotenv';

// Load .env from the repository root when run through npm workspace scripts.
config({ path: resolve(process.cwd(), '../../.env') });
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { DEAD_LETTER_QUEUE_NAME } from '../../shared/src/dead-letter';
import { FLAGS } from '../../shared/src/feature-flags';
import { createLogger } from '../../shared/src/logger';
import { createConnection } from '../../shared/src/redis';
import { registerWorkerFailureListener } from '../../shared/src/worker-failure-listener';

import { processEmailJob } from './processors/email.processor';

const logger = createLogger('email-worker');
const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

const emailWorker = new Worker(
  QUEUE_NAMES.NOTIFICATIONS_EMAIL,
  async (job) => {
    logger.info('Processing email job', { jobId: job.id });
    return processEmailJob(job);
  },
  {
    connection,
    concurrency: 20,
    // Provider-friendly throttle: cap outbound to 100 emails/minute across the
    // pool so a burst (e.g. a large digest fan-out) cannot trip rate limits.
    limiter: {
      max: 100,
      duration: 60000,
    },
  },
);

emailWorker.on('completed', (job) => {
  logger.info('Email job completed', { jobId: job.id });
});

registerWorkerFailureListener({
  worker: emailWorker,
  enabled: FLAGS.DEAD_LETTER,
  dlq: deadLetterQueue,
  queueName: QUEUE_NAMES.NOTIFICATIONS_EMAIL,
  logFailure: (job, err) => {
    logger.error('Email job failed', { jobId: job?.id, error: err.message });
  },
});

emailWorker.on('error', (err) => {
  logger.error('Email worker error', { error: err.message });
});

let shuttingDown = false;

// Single guarded shutdown for both signals: stop intake, finish the in-flight
// send, then release the worker lock, dead-letter queue, and Redis connection.
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down email worker', { signal });

  try {
    await emailWorker.close();
    await deadLetterQueue.close();
    await connection.quit();
  } catch (error) {
    logger.error('Error during email worker shutdown', {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

logger.info('Email worker started', { queue: QUEUE_NAMES.NOTIFICATIONS_EMAIL });

