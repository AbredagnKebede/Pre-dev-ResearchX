import type { JobsOptions, Queue } from 'bullmq';

export const OUTBOX_QUEUE_EVENT_TYPE = 'bullmq.queue.publish';

export interface QueueOutboxPayload {
  queueName: string;
  jobName: string;
  data: Record<string, unknown>;
  options?: JobsOptions;
}

export interface QueueOutboxEventInput {
  idempotencyKey: string;
  aggregateType?: string;
  aggregateId?: string;
  payload: QueueOutboxPayload;
  metadata?: Record<string, unknown>;
}

export interface OutboxEventRecord {
  id: string;
  idempotencyKey: string;
  eventType: string;
  payload: QueueOutboxPayload;
  attemptsMade: number;
}

type PrismaLike = {
  outboxEvent: {
    upsert(args: unknown): Promise<unknown>;
    createMany(args: unknown): Promise<unknown>;
    findFirst(args: unknown): Promise<unknown>;
    findUnique(args: unknown): Promise<unknown>;
    updateMany(args: unknown): Promise<{ count: number }>;
    update(args: unknown): Promise<unknown>;
  };
};

export function buildQueueOutboxPayload(
  queueName: string,
  jobName: string,
  data: Record<string, unknown>,
  options?: JobsOptions,
): QueueOutboxPayload {
  return {
    queueName,
    jobName,
    data,
    ...(options ? { options } : {}),
  };
}

export async function createQueueOutboxEvent(
  prisma: PrismaLike,
  input: QueueOutboxEventInput,
): Promise<void> {
  await prisma.outboxEvent.upsert({
    where: { idempotencyKey: input.idempotencyKey },
    create: {
      idempotencyKey: input.idempotencyKey,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      eventType: OUTBOX_QUEUE_EVENT_TYPE,
      payload: input.payload,
      metadata: input.metadata,
      status: 'pending',
    },
    update: {},
  });
}

export async function createQueueOutboxEvents(
  prisma: PrismaLike,
  inputs: QueueOutboxEventInput[],
): Promise<void> {
  if (inputs.length === 0) return;

  await prisma.outboxEvent.createMany({
    data: inputs.map((input) => ({
      idempotencyKey: input.idempotencyKey,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      eventType: OUTBOX_QUEUE_EVENT_TYPE,
      payload: input.payload,
      metadata: input.metadata,
      status: 'pending',
    })),
    skipDuplicates: true,
  });
}

export async function claimNextOutboxEvent(
  prisma: PrismaLike,
  options: { stalePublishingAfterMs?: number } = {},
): Promise<OutboxEventRecord | null> {
  const now = new Date();
  const stalePublishingCutoff = new Date(
    now.getTime() - (options.stalePublishingAfterMs ?? 5 * 60_000),
  );
  const candidate = await prisma.outboxEvent.findFirst({
    where: {
      eventType: OUTBOX_QUEUE_EVENT_TYPE,
      OR: [
        {
          status: { in: ['pending', 'failed'] },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
        {
          status: 'publishing',
          updatedAt: { lte: stalePublishingCutoff },
        },
      ],
    },
    orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
  }) as { id: string } | null;

  if (!candidate) return null;

  const claimed = await prisma.outboxEvent.updateMany({
    where: {
      id: candidate.id,
      OR: [
        {
          status: { in: ['pending', 'failed'] },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
        {
          status: 'publishing',
          updatedAt: { lte: stalePublishingCutoff },
        },
      ],
    },
    data: {
      status: 'publishing',
      attemptsMade: { increment: 1 },
      updatedAt: now,
    },
  });

  if (claimed.count !== 1) return null;

  const event = await prisma.outboxEvent.findUnique({
    where: { id: candidate.id },
  }) as {
    id: string;
    idempotencyKey: string;
    eventType: string;
    payload: QueueOutboxPayload;
    attemptsMade: number;
  } | null;

  return event;
}

export async function dispatchOutboxEvent(
  prisma: PrismaLike,
  queues: Record<string, Queue>,
  event: OutboxEventRecord,
  options: { maxAttempts?: number; baseBackoffMs?: number } = {},
): Promise<'published' | 'retry_scheduled' | 'dead_letter'> {
  const maxAttempts = options.maxAttempts ?? 5;
  const baseBackoffMs = options.baseBackoffMs ?? 30_000;

  try {
    const queue = queues[event.payload.queueName];
    if (!queue) {
      throw new Error(`No BullMQ queue registered for ${event.payload.queueName}`);
    }

    await queue.add(
      event.payload.jobName,
      event.payload.data,
      event.payload.options,
    );

    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: {
        status: 'published',
        publishedAt: new Date(),
        lastError: null,
        nextAttemptAt: null,
      },
    });
    return 'published';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const exhausted = event.attemptsMade >= maxAttempts;
    const nextDelayMs = Math.min(
      baseBackoffMs * Math.pow(2, Math.max(0, event.attemptsMade - 1)),
      15 * 60_000,
    );

    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: {
        status: exhausted ? 'dead_letter' : 'failed',
        lastError: message,
        nextAttemptAt: exhausted ? null : new Date(Date.now() + nextDelayMs),
      },
    });

    return exhausted ? 'dead_letter' : 'retry_scheduled';
  }
}

export async function dispatchOutboxBatch(args: {
  prisma: PrismaLike;
  queues: Record<string, Queue>;
  batchSize?: number;
  maxAttempts?: number;
  baseBackoffMs?: number;
  stalePublishingAfterMs?: number;
  metrics?: {
    increment(name: string, labels?: Record<string, string | number | boolean | undefined>, value?: number): void;
  };
}): Promise<{ processed: number; published: number; retryScheduled: number; deadLetter: number }> {
  const batchSize = args.batchSize ?? 25;
  const result = {
    processed: 0,
    published: 0,
    retryScheduled: 0,
    deadLetter: 0,
  };

  for (let i = 0; i < batchSize; i++) {
    const event = await claimNextOutboxEvent(args.prisma, {
      stalePublishingAfterMs: args.stalePublishingAfterMs,
    });
    if (!event) break;

    result.processed += 1;
    const outcome = await dispatchOutboxEvent(args.prisma, args.queues, event, {
      maxAttempts: args.maxAttempts,
      baseBackoffMs: args.baseBackoffMs,
    });
    const labels = {
      queue_name: event.payload.queueName,
      event_type: event.eventType,
      status: outcome,
    };
    args.metrics?.increment('outbox_event_dispatch_total', labels);

    if (outcome === 'published') result.published += 1;
    if (outcome === 'retry_scheduled') result.retryScheduled += 1;
    if (outcome === 'dead_letter') result.deadLetter += 1;
  }

  return result;
}
