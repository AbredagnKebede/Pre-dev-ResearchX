import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/digest-worker/src)
config({ path: resolve(__dirname, '../../.env') });

import { createConnection } from '@workers/shared/redis';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processWeeklyDigest } from './processors/digest.processor';

const connection = createConnection();

const worker = new Worker(
  QUEUE_NAMES.DIGESTS_WEEKLY,
  async (job) => {
    console.log(`[Digest Worker] Processing job ${job.id}`);
    return await processWeeklyDigest(job);
  },
  {
    connection,
    concurrency: 1,
  },
);

worker.on('completed', (job) => {
  console.log(`[Digest Worker] Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`[Digest Worker] Job ${job?.id} failed:`, err);
});

worker.on('error', (err) => {
  console.error('[Digest Worker] Error:', err);
});

console.log(`[Digest Worker] Started (${QUEUE_NAMES.DIGESTS_WEEKLY})`);
