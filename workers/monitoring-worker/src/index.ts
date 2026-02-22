import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/monitoring-worker/src)
config({ path: resolve(__dirname, '../../.env') });

import { createConnection } from '@workers/shared/redis';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processMonitoringScrape } from './processors/monitoring.processor';

const connection = createConnection();

const worker = new Worker(
  QUEUE_NAMES.MONITORING_SCRAPE,
  async (job) => {
    console.log(`[Monitoring Worker] Processing job ${job.id}`);
    return await processMonitoringScrape(job);
  },
  {
    connection,
    concurrency: 2,
  },
);

worker.on('completed', (job) => {
  console.log(`[Monitoring Worker] Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`[Monitoring Worker] Job ${job?.id} failed:`, err);
});

worker.on('error', (err) => {
  console.error('[Monitoring Worker] Error:', err);
});

console.log(`[Monitoring Worker] Started (${QUEUE_NAMES.MONITORING_SCRAPE})`);
