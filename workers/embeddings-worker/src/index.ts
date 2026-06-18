// Polyfill fetch for @google/generative-ai SDK before any other imports
if (typeof globalThis.fetch === 'undefined') {
  const { fetch, Headers, Request, Response } = require('undici');
  globalThis.fetch = fetch;
  globalThis.Headers = Headers;
  globalThis.Request = Request;
  globalThis.Response = Response;
}

import { config } from 'dotenv';

import { resolve } from 'path';

import { ConfigService } from '@nestjs/config';


const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { DEAD_LETTER_QUEUE_NAME } from '@workers/shared/dead-letter';
import { FLAGS } from '@workers/shared/feature-flags';
import { createLogger } from '@workers/shared/logger';
import { createConnection } from '@workers/shared/redis';
import { registerWorkerFailureListener } from '@workers/shared/worker-failure-listener';
import { Queue, Worker } from 'bullmq';

import { PineconeService } from '../../../backend/src/common/pinecone/pinecone.service';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';

import {
  processEmbeddings,
  closeEmbeddingsResources,
} from './processors/embeddings.processor';

const logger = createLogger('embeddings-worker');
const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

async function main(): Promise<void> {
  const configService = new ConfigService();
  const pineconeService = new PineconeService(configService);
  await pineconeService.init();

  const worker = new Worker(
    QUEUE_NAMES.EMBEDDINGS_GENERATE,
    async (job) => {
      logger.info('Processing embeddings job', { jobId: job.id });
      return processEmbeddings(job, { pineconeService });
    },
    {
      connection,
      concurrency: 2,
      // Embedding a full report can take minutes (batched Gemini calls); a long
      // lock with periodic renewal prevents BullMQ from declaring the job stalled.
      lockDuration: 600000,
      lockRenewTime: 30000,
    },
  );

  worker.on('completed', (job) => {
    logger.info('Embeddings job completed', { jobId: job.id });
  });

  registerWorkerFailureListener({
    worker,
    enabled: FLAGS.DEAD_LETTER,
    dlq: deadLetterQueue,
    queueName: QUEUE_NAMES.EMBEDDINGS_GENERATE,
    logFailure: (job, err) => {
      logger.error('Embeddings job failed', { jobId: job?.id, error: err.message });
    },
  });

  worker.on('error', (err) => {
    logger.error('Embeddings worker error', { error: err.message });
  });

  logger.info('Embeddings worker started', { queue: QUEUE_NAMES.EMBEDDINGS_GENERATE });

  let shuttingDown = false;

  // Guarded shutdown: drain the in-flight job, then release the worker lock,
  // dead-letter queue, the worker's Redis connection, and the processor's
  // module-level resources (Prisma + key-pool Redis) so nothing leaks.
  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down embeddings worker', { signal });

    try {
      await worker.close();
      await closeEmbeddingsResources();
      await deadLetterQueue.close();
      await connection.quit();
    } catch (error) {
      logger.error('Error during embeddings worker shutdown', {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      process.exit(0);
    }
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  logger.error('Embeddings worker failed to start', {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});

