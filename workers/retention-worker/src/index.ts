import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker } from 'bullmq';

config({ path: resolve(__dirname, '../../.env') });
if (!process.env.DATABASE_URL) {
  config({ path: resolve(__dirname, '../../../.env') });
}

import { createConnection } from '@workers/shared/redis';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processRetentionCleanup } from './processors/retention.processor';

const connection = createConnection();

const worker = new Worker(
  QUEUE_NAMES.RETENTION_CLEANUP,
  async (job) => {
    console.log(`[Retention Worker] Processing job ${job.id}`);
    return await processRetentionCleanup(job);
  },
  {
    connection,
    concurrency: 1,
  },
);

worker.on('completed', (job) => {
  console.log(`[Retention Worker] Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`[Retention Worker] Job ${job?.id} failed:`, err);
});

worker.on('error', (err) => {
  console.error('[Retention Worker] Error:', err);
});

console.log(`[Retention Worker] Started (${QUEUE_NAMES.RETENTION_CLEANUP})`);
