import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker } from 'bullmq';

// Load .env from root directory (two levels up from workers/pdf-worker/src)
config({ path: resolve(__dirname, '../../.env') });
import {
  disconnectWorkerDependencies,
  getWorkerRedisConnection,
} from '@workers/shared/dependencies';
import { startWorkerHealthServer } from '@workers/shared/health-server';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { processPdfGeneration } from './processors/pdf-generation.processor';
import { closePuppeteerBrowser } from './services/browser-pool';

const connection = getWorkerRedisConnection();
const logger = createLogger('pdf-worker');

const worker = new Worker(
  'pdf-generation',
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

async function shutdown(signal: string): Promise<void> {
  logger.info('Graceful shutdown started', { signal });
  await worker.close();
  await closePuppeteerBrowser();
  await new Promise<void>((resolveServer) => healthServer.close(() => resolveServer()));
  await disconnectWorkerDependencies();
  logger.info('Graceful shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

logger.info('PDF worker started', { queueName: 'pdf-generation' });
