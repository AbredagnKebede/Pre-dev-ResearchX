import 'dotenv/config';
import { Worker } from 'bullmq';

import { createConnection } from './redis';

const connection = createConnection();

const worker = new Worker(
  'research-queue',
  async (job) => {
    console.log(`Processing research job ${job.id}`);
    // Worker implementation will be added later
    return Promise.resolve({ status: 'completed' });
  },
  {
    connection,
    concurrency: 5,
  }
);

worker.on('completed', (job) => {
  console.log(`Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`Job ${job?.id} failed:`, err);
});

console.log('Research worker started');
