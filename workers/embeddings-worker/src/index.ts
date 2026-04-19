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
import { Queue, Worker } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { PineconeService } from '../../../backend/src/common/pinecone/pinecone.service';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { createConnection } from '@workers/shared/redis';
import { FLAGS } from '@workers/shared/feature-flags';
import {
  DEAD_LETTER_QUEUE_NAME,
  maybeSendToDeadLetter,
} from '@workers/shared/dead-letter';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processEmbeddings } from './processors/embeddings.processor';

const connection = createConnection();
const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, { connection });

async function main() {
  const configService = new ConfigService();
  const pineconeService = new PineconeService(configService);
  await pineconeService.init();

  const worker = new Worker(
    QUEUE_NAMES.EMBEDDINGS_GENERATE,
    async (job) => {
      console.log(`[Embeddings Worker] Processing job ${job.id}`);
      return await processEmbeddings(job, { pineconeService });
    },
    {
      connection,
      concurrency: 2,
      lockDuration: 600000,
      lockRenewTime: 30000,
    },
  );

  worker.on('completed', (job) => {
    console.log(`[Embeddings Worker] Job ${job.id} completed`);
  });

  worker.on('failed', (job, err) => {
    void maybeSendToDeadLetter({
      enabled: FLAGS.DEAD_LETTER,
      dlq: deadLetterQueue,
      job,
      error: err,
      queueName: QUEUE_NAMES.EMBEDDINGS_GENERATE,
    });
    console.error(`[Embeddings Worker] Job ${job?.id} failed:`, err);
  });

  worker.on('error', (err) => {
    console.error('[Embeddings Worker] Error:', err);
  });

  console.log(`Embeddings worker started (${QUEUE_NAMES.EMBEDDINGS_GENERATE})`);

  async function shutdown(signal: string): Promise<void> {
    console.log(`[Embeddings Worker] Graceful shutdown started (${signal})`);
    await worker.close();
    await deadLetterQueue.close();
    await connection.quit();
    process.exit(0);
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main();

