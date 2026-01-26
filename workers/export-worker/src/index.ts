import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/export-worker/src)
const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { createConnection } from '@workers/shared/redis';
import { processExportGeneration } from './processors/export-generation.processor';

const connection = createConnection();

const worker = new Worker(
  'exports-generation',
  async (job) => {
    console.log(`[Export Worker] Processing job ${job.id}`);
    return await processExportGeneration(job);
  },
  {
    connection,
    concurrency: 5,
  },
);

worker.on('completed', (job) => {
  console.log(`[Export Worker] Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`[Export Worker] Job ${job?.id} failed:`, err);
});

console.log('Export worker started (exports-generation)');
