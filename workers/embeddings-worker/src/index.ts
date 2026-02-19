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
import { Worker } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { PineconeService } from '../../../backend/src/common/pinecone/pinecone.service';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { createConnection } from '@workers/shared/redis';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processEmbeddings } from './processors/embeddings.processor';

const connection = createConnection();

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
    console.error(`[Embeddings Worker] Job ${job?.id} failed:`, err);
  });

  worker.on('error', (err) => {
    console.error('[Embeddings Worker] Error:', err);
  });

  console.log(`Embeddings worker started (${QUEUE_NAMES.EMBEDDINGS_GENERATE})`);
}

main();

