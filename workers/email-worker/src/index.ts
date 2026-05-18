import { config } from 'dotenv';
import { resolve } from 'path';
import { Queue, Worker } from 'bullmq';

// Load .env from the repository root when run through npm workspace scripts.
config({ path: resolve(process.cwd(), '../../.env') });
import { createConnection } from '../../shared/src/redis';
import { FLAGS } from '../../shared/src/feature-flags';
import { DEAD_LETTER_QUEUE_NAME } from '../../shared/src/dead-letter';
import { registerWorkerFailureListener } from '../../shared/src/worker-failure-listener';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processEmailJob } from './processors/email.processor';

const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

// Worker for notifications-email queue
const emailWorker = new Worker(
  QUEUE_NAMES.NOTIFICATIONS_EMAIL,
  async (job) => {
    console.log(`[Email Worker] Processing job ${job.id} - Type: ${job.data.type}`);
    return await processEmailJob(job);
  },
  {
    connection,
    concurrency: 20,
    limiter: {
      max: 100,
      duration: 60000, // Max 100 emails per minute
    },
  },
);

// Event handlers
emailWorker.on('completed', (job) => {
  console.log(`[Email Worker] Job ${job.id} completed`);
});

registerWorkerFailureListener({
  worker: emailWorker,
  enabled: FLAGS.DEAD_LETTER,
  dlq: deadLetterQueue,
  queueName: QUEUE_NAMES.NOTIFICATIONS_EMAIL,
  logFailure: (job, err) => {
    console.error(`[Email Worker] Job ${job?.id} failed:`, err);
  },
});

emailWorker.on('error', (err) => {
  console.error('[Email Worker] Error:', err);
});

console.log('[Email Worker] Started and listening for jobs...');

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('[Email Worker] SIGTERM received, shutting down...');
  await emailWorker.close();
  await deadLetterQueue.close();
  await connection.quit();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('[Email Worker] SIGINT received, shutting down...');
  await emailWorker.close();
  await deadLetterQueue.close();
  await connection.quit();
  process.exit(0);
});

