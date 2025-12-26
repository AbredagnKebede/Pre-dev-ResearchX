import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/monitoring-worker/src)
config({ path: resolve(__dirname, '../../.env') });

import { createConnection } from '@workers/shared/redis';

const connection = createConnection();

const worker = new Worker(
  'monitoring-queue',
  async (job) => {
    console.log(`Processing monitoring job ${job.id}`);
    // Worker implementation will be added later
    return Promise.resolve({ status: 'completed' });
  },
  {
    connection,
    concurrency: 2,
  }
);

worker.on('completed', (job) => {
  console.log(`Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`Job ${job?.id} failed:`, err);
});

console.log('Monitoring worker started');
