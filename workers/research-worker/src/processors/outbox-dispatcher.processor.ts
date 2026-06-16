import { dispatchOutboxBatch } from '@backend/common/outbox/outbox-events';
import { QUEUE_NAMES } from '@backend/common/queues/queue-names';
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { Job, Queue } from 'bullmq';

const prisma = getWorkerPrisma();
const connection = getWorkerRedisConnection();
const logger = createLogger('outbox-dispatcher');

const queues: Record<string, Queue> = {
  [QUEUE_NAMES.RESEARCH_SUBMISSIONS]: new Queue(QUEUE_NAMES.RESEARCH_SUBMISSIONS, { connection }),
  [QUEUE_NAMES.RESEARCH_TASKS]: new Queue(QUEUE_NAMES.RESEARCH_TASKS, { connection }),
  [QUEUE_NAMES.RESEARCH_SYNTHESIS]: new Queue(QUEUE_NAMES.RESEARCH_SYNTHESIS, { connection }),
  [QUEUE_NAMES.RESEARCH_REFINEMENTS]: new Queue(QUEUE_NAMES.RESEARCH_REFINEMENTS, { connection }),
  [QUEUE_NAMES.PDF_GENERATION]: new Queue(QUEUE_NAMES.PDF_GENERATION, { connection }),
  [QUEUE_NAMES.EMBEDDINGS_GENERATE]: new Queue(QUEUE_NAMES.EMBEDDINGS_GENERATE, { connection }),
  [QUEUE_NAMES.NOTIFICATIONS_EMAIL]: new Queue(QUEUE_NAMES.NOTIFICATIONS_EMAIL, { connection }),
};

export async function processOutboxDispatch(job: Job) {
  const batchSize = Number(job.data?.batch_size ?? process.env.OUTBOX_DISPATCH_BATCH_SIZE ?? 25);
  const result = await dispatchOutboxBatch({
    prisma: prisma as any,
    queues,
    batchSize,
    maxAttempts: Number(process.env.OUTBOX_MAX_ATTEMPTS ?? 5),
    baseBackoffMs: Number(process.env.OUTBOX_BACKOFF_DELAY_MS ?? 30_000),
    stalePublishingAfterMs: Number(process.env.OUTBOX_STALE_PUBLISHING_MS ?? 5 * 60_000),
    sideEffects: {
      prisma: prisma as any,
      redis: connection as any,
    },
    metrics,
  });

  logger.info('Outbox dispatch batch processed', {
    jobId: String(job.id ?? ''),
    ...result,
  });

  return result;
}
