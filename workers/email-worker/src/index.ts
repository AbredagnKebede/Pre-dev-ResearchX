import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/email-worker/src)
config({ path: resolve(__dirname, '../../../.env') });
import { createConnection } from '@workers/shared/redis';
import { processEmailJob } from './processors/email.processor';

const connection = createConnection();

// Worker for notifications-email queue
const emailWorker = new Worker(
  'notifications-email',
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

emailWorker.on('failed', (job, err) => {
  console.error(`[Email Worker] Job ${job?.id} failed:`, err);
});

emailWorker.on('error', (err) => {
  console.error('[Email Worker] Error:', err);
});

console.log('[Email Worker] Started and listening for jobs...');

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('[Email Worker] SIGTERM received, shutting down...');
  await emailWorker.close();
  await connection.quit();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('[Email Worker] SIGINT received, shutting down...');
  await emailWorker.close();
  await connection.quit();
  process.exit(0);
});

