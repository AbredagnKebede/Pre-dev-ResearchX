import 'dotenv/config';
import { Worker } from 'bullmq';

import { createConnection } from './redis';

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
