import { config } from 'dotenv';

import { resolve } from 'path';

import { Queue, Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/pdf-worker/src)
config({ path: resolve(__dirname, '../../.env') });
import {
  DEAD_LETTER_QUEUE_NAME,
  maybeSendToDeadLetter,
} from '@workers/shared/dead-letter';
import {
  disconnectWorkerDependencies,
  getWorkerRedisConnection,
} from '@workers/shared/dependencies';
import { FLAGS } from '@workers/shared/feature-flags';
import { startWorkerHealthServer } from '@workers/shared/health-server';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';

import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';

import { processPdfGeneration } from './processors/pdf-generation.processor';
import { closePuppeteerBrowser } from './services/browser-pool';

const connection = getWorkerRedisConnection();
const logger = createLogger('pdf-worker');
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

const worker = new Worker(
  QUEUE_NAMES.PDF_GENERATION,
  async (job) => {
    logger.child({
      correlationId: job.data?.correlation_id,
      researchProjectId: job.data?.research_project_id,
      jobId: String(job.id ?? ''),
    }).info('Processing PDF job');
    return await processPdfGeneration(job);
  },
  {
    connection,
    concurrency: 3,
  },
);

worker.on('completed', (job) => {
  const durationSeconds = Math.max((Date.now() - job.timestamp) / 1000, 0);
  metrics.observe('queue_job_duration_seconds', durationSeconds, {
    queue_name: 'pdf-generation',
    status: 'success',
  });
  logger.info('PDF job completed', {
    jobId: String(job.id ?? ''),
    durationSeconds,
    attemptsMade: job.attemptsMade,
  });
});

worker.on('failed', (job, err) => {
  metrics.increment('queue_job_failed_total', { queue_name: 'pdf-generation' });
  void maybeSendToDeadLetter({
    enabled: FLAGS.DEAD_LETTER,
    dlq: deadLetterQueue,
    job,
    error: err,
    queueName: QUEUE_NAMES.PDF_GENERATION,
  });
  logger.error('PDF job failed', {
    jobId: String(job?.id ?? ''),
    attemptsMade: job?.attemptsMade ?? 0,
    error: err,
  });
});

const healthServer = startWorkerHealthServer({
  port: parseInt(process.env.PDF_WORKER_HEALTH_PORT || '9102', 10),
  workers: [worker],
  logger,
});

let shuttingDown = false;

// Guarded so a second signal cannot double-close. Each resource close is awaited;
// the Puppeteer browser MUST be closed or a zombie Chrome process leaks.
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Graceful shutdown started', { signal });
  try {
    await worker.close();
    await deadLetterQueue.close();
    await closePuppeteerBrowser();
    await new Promise<void>((resolveServer) => healthServer.close(() => resolveServer()));
    await disconnectWorkerDependencies();
    logger.info('Graceful shutdown complete');
  } catch (error) {
    logger.error('Error during PDF worker shutdown', {
      error: error instanceof Error ? error : new Error(String(error)),
    });
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

logger.info('PDF worker started', { queueName: QUEUE_NAMES.PDF_GENERATION });
