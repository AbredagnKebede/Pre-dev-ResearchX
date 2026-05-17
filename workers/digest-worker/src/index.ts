import { config } from 'dotenv';
import { resolve } from 'path';
import { Queue, Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/digest-worker/src)
config({ path: resolve(process.cwd(), '../../.env') });

import { createConnection } from '../../shared/src/redis';
import { FLAGS } from '../../shared/src/feature-flags';
import { DEAD_LETTER_QUEUE_NAME } from '../../shared/src/dead-letter';
import { registerWorkerFailureListener } from '../../shared/src/worker-failure-listener';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processWeeklyDigest } from './processors/digest.processor';

const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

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

registerWorkerFailureListener({
  worker,
  enabled: FLAGS.DEAD_LETTER,
  dlq: deadLetterQueue,
  queueName: QUEUE_NAMES.DIGESTS_WEEKLY,
  logFailure: (job, err) => {
    console.error(`[Digest Worker] Job ${job?.id} failed:`, err);
  },
});

worker.on('error', (err) => {
  console.error('[Digest Worker] Error:', err);
});

console.log(`[Digest Worker] Started (${QUEUE_NAMES.DIGESTS_WEEKLY})`);
