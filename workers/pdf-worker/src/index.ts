import 'dotenv/config';
import { Worker } from 'bullmq';

import { createConnection } from './redis';

const connection = createConnection();

const worker = new Worker(
  'pdf-queue',
  async (job) => {
    console.log(`Processing PDF generation job ${job.id}`);
    // Worker implementation will be added later
    return Promise.resolve({ status: 'completed' });
  },
  {
    connection,
    concurrency: 3,
  }
);

worker.on('completed', (job) => {
  console.log(`Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`Job ${job?.id} failed:`, err);
});

console.log('PDF worker started');
