import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/pdf-worker/src)
config({ path: resolve(__dirname, '../../.env') });
import { createConnection } from '@workers/shared/redis';
import { processPdfGeneration } from './processors/pdf-generation.processor';

const connection = createConnection();

const worker = new Worker(
  'pdf-generation',
  async (job) => {
    console.log(`[PDF Worker] Processing job ${job.id}`);
    return await processPdfGeneration(job);
  },
  {
    connection,
    concurrency: 3,
  },
);

worker.on('completed', (job) => {
  console.log(`[PDF Worker] Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`[PDF Worker] Job ${job?.id} failed:`, err);
});

console.log('PDF worker started (pdf-generation)');
