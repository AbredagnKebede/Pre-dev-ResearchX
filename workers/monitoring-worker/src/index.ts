import { config } from 'dotenv';
import { resolve } from 'path';
import { Queue, Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/monitoring-worker/src)
config({ path: resolve(process.cwd(), '../../.env') });

import { createConnection } from '../../shared/src/redis';
import { FLAGS } from '../../shared/src/feature-flags';
import { DEAD_LETTER_QUEUE_NAME } from '../../shared/src/dead-letter';
import { registerWorkerFailureListener } from '../../shared/src/worker-failure-listener';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processMonitoringScrape } from './processors/monitoring.processor';

const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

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

registerWorkerFailureListener({
  worker,
  enabled: FLAGS.DEAD_LETTER,
  dlq: deadLetterQueue,
  queueName: QUEUE_NAMES.MONITORING_SCRAPE,
  logFailure: (job, err) => {
    console.error(`[Monitoring Worker] Job ${job?.id} failed:`, err);
  },
});

worker.on('error', (err) => {
  console.error('[Monitoring Worker] Error:', err);
});

console.log(`[Monitoring Worker] Started (${QUEUE_NAMES.MONITORING_SCRAPE})`);
