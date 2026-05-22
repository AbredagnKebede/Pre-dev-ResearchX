import type { Queue } from 'bullmq';

import {
  buildQueueOutboxPayload,
  claimNextOutboxEvent,
  createQueueOutboxEvent,
  createQueueOutboxEvents,
  dispatchOutboxBatch,
  dispatchOutboxEvent,
} from './outbox-events';

type PrismaLike = {
  outboxEvent: {
    upsert(args: unknown): Promise<unknown>;
    createMany(args: unknown): Promise<unknown>;
    findFirst(args: unknown): Promise<unknown>;
    findUnique(args: unknown): Promise<unknown>;
    updateMany(args: unknown): Promise<{ count: number }>;
    update(args: unknown): Promise<unknown>;
  };
  notification?: {
    upsert(args: unknown): Promise<{
      id: string;
      userId: string;
      type: string;
      title: string;
      body: string | null;
      data: unknown;
      isRead: boolean;
      createdAt: Date;
    }>;
  };
};

function makePrismaMock() {
  return {
    outboxEvent: {
      upsert: jest.fn().mockResolvedValue({}),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
  };
}

describe('Step 11 — outbox events', () => {
  it('creates queue outbox events idempotently by idempotency key', async () => {
    const prisma = makePrismaMock();
    const payload = buildQueueOutboxPayload(
      'research-submissions',
      'process-submission',
      {
        research_project_id: 'project-1',
      },
      { jobId: 'submission-project-1' }
    );

    await createQueueOutboxEvent(prisma as unknown as PrismaLike, {
      idempotencyKey: 'submission-project-1',
      aggregateType: 'research_project',
      aggregateId: 'project-1',
      payload,
    });

    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'submission-project-1' },
        create: expect.objectContaining({
          eventType: 'bullmq.queue.publish',
          payload,
          status: 'pending',
        }),
        update: {},
      })
    );
  });

  it('creates many outbox events with skipDuplicates for idempotent task fan-out', async () => {
    const prisma = makePrismaMock();

    await createQueueOutboxEvents(prisma as unknown as PrismaLike, [
      {
        idempotencyKey: 'task-1',
        aggregateType: 'research_task',
        aggregateId: 'task-1',
        payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
          task_row_id: 'task-1',
        }),
      },
    ]);

    expect(prisma.outboxEvent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: [
          expect.objectContaining({
            idempotencyKey: 'task-1',
            status: 'pending',
          }),
        ],
      })
    );
  });

  it('claims the next due event with a CAS-style status update', async () => {
    const prisma = makePrismaMock();
    prisma.outboxEvent.findFirst.mockResolvedValue({ id: 'event-1' });
    prisma.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
    prisma.outboxEvent.findUnique.mockResolvedValue({
      id: 'event-1',
      idempotencyKey: 'task-1',
      eventType: 'bullmq.queue.publish',
      attemptsMade: 1,
      payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
        task_row_id: 'task-1',
      }),
    });

    const event = await claimNextOutboxEvent(prisma as unknown as PrismaLike);

    expect(event).toMatchObject({ id: 'event-1', attemptsMade: 1 });
    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'event-1',
          OR: expect.arrayContaining([
            expect.objectContaining({ status: { in: ['pending', 'failed'] } }),
          ]),
        }),
        data: expect.objectContaining({
          status: 'publishing',
          attemptsMade: { increment: 1 },
        }),
      })
    );
  });

  it('reclaims stale publishing events so dispatcher crashes do not strand work', async () => {
    const prisma = makePrismaMock();
    prisma.outboxEvent.findFirst.mockResolvedValue({ id: 'event-1' });
    prisma.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
    prisma.outboxEvent.findUnique.mockResolvedValue({
      id: 'event-1',
      idempotencyKey: 'task-1',
      eventType: 'bullmq.queue.publish',
      attemptsMade: 2,
      payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
        task_row_id: 'task-1',
      }),
    });

    const event = await claimNextOutboxEvent(prisma as unknown as PrismaLike, {
      stalePublishingAfterMs: 60_000,
    });

    expect(event).toMatchObject({ id: 'event-1', attemptsMade: 2 });
    expect(prisma.outboxEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          eventType: {
            in: ['bullmq.queue.publish', 'collaboration.side_effect'],
          },
          OR: expect.arrayContaining([
            expect.objectContaining({
              status: 'publishing',
              updatedAt: expect.objectContaining({ lte: expect.any(Date) }),
            }),
          ]),
        }),
      })
    );
  });

  it('does not claim a row when the CAS update loses the race', async () => {
    const prisma = makePrismaMock();
    prisma.outboxEvent.findFirst.mockResolvedValue({ id: 'event-1' });
    prisma.outboxEvent.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      claimNextOutboxEvent(prisma as unknown as PrismaLike)
    ).resolves.toBeNull();
    expect(prisma.outboxEvent.findUnique).not.toHaveBeenCalled();
  });

  it('publishes to the mapped BullMQ queue and marks event published', async () => {
    const prisma = makePrismaMock();
    const queue = { add: jest.fn().mockResolvedValue(undefined) };
    const event = {
      id: 'event-1',
      idempotencyKey: 'task-1',
      eventType: 'bullmq.queue.publish',
      attemptsMade: 1,
      payload: buildQueueOutboxPayload(
        'research-tasks',
        'process-task',
        { task_row_id: 'task-1' },
        { jobId: 'task-1' }
      ),
    };

    const result = await dispatchOutboxEvent(
      prisma as unknown as PrismaLike,
      { 'research-tasks': queue as unknown as Queue },
      event
    );

    expect(result).toBe('published');
    expect(queue.add).toHaveBeenCalledWith(
      'process-task',
      { task_row_id: 'task-1' },
      { jobId: 'task-1' }
    );
    expect(prisma.outboxEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'event-1' },
        data: expect.objectContaining({ status: 'published' }),
      })
    );
  });

  it('schedules retry on publish failure and dead-letters after max attempts', async () => {
    const prisma = makePrismaMock();
    const queue = { add: jest.fn().mockRejectedValue(new Error('Redis down')) };

    const retry = await dispatchOutboxEvent(
      prisma as unknown as PrismaLike,
      { 'research-tasks': queue as unknown as Queue },
      {
        id: 'event-1',
        idempotencyKey: 'task-1',
        eventType: 'bullmq.queue.publish',
        attemptsMade: 1,
        payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
          task_row_id: 'task-1',
        }),
      },
      { maxAttempts: 2 }
    );
    expect(retry).toBe('retry_scheduled');

    const dead = await dispatchOutboxEvent(
      prisma as unknown as PrismaLike,
      { 'research-tasks': queue as unknown as Queue },
      {
        id: 'event-2',
        idempotencyKey: 'task-2',
        eventType: 'bullmq.queue.publish',
        attemptsMade: 2,
        payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
          task_row_id: 'task-2',
        }),
      },
      { maxAttempts: 2 }
    );
    expect(dead).toBe('dead_letter');
  });

  it('dispatches a batch idempotently through claim and publish', async () => {
    const prisma = makePrismaMock();
    prisma.outboxEvent.findFirst
      .mockResolvedValueOnce({ id: 'event-1' })
      .mockResolvedValueOnce(null);
    prisma.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
    prisma.outboxEvent.findUnique.mockResolvedValue({
      id: 'event-1',
      idempotencyKey: 'task-1',
      eventType: 'bullmq.queue.publish',
      attemptsMade: 1,
      payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
        task_row_id: 'task-1',
      }),
    });
    const queue = { add: jest.fn().mockResolvedValue(undefined) };

    const result = await dispatchOutboxBatch({
      prisma: prisma as unknown as PrismaLike,
      queues: { 'research-tasks': queue as unknown as Queue },
      batchSize: 5,
    });

    expect(result).toMatchObject({ processed: 1, published: 1 });
  });

  it('publishes Redis collaboration side effects and marks them published', async () => {
    const prisma = makePrismaMock();
    const redis = { publish: jest.fn().mockResolvedValue(1) };
    const event = {
      id: '11111111-1111-4111-8111-111111111111',
      idempotencyKey: 'comment-created',
      eventType: 'collaboration.side_effect',
      attemptsMade: 1,
      payload: {
        kind: 'redis.publish' as const,
        channel: 'collaboration:project-1',
        message: { type: 'comment:created', data: { comment_id: 'comment-1' } },
      },
    };

    const result = await dispatchOutboxEvent(
      prisma as unknown as PrismaLike,
      {},
      event,
      {
        sideEffects: { redis },
      }
    );

    expect(result).toBe('published');
    expect(redis.publish).toHaveBeenCalledWith(
      'collaboration:project-1',
      JSON.stringify(event.payload.message)
    );
  });

  it('upserts notification side effects with event id before publishing realtime payload', async () => {
    const prisma = makePrismaMock() as unknown as PrismaLike;
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    prisma.notification = {
      upsert: jest.fn().mockResolvedValue({
        id: '22222222-2222-4222-8222-222222222222',
        userId: 'user-1',
        type: 'invite',
        title: 'Invite accepted',
        body: null,
        data: { inviteId: 'invite-1' },
        isRead: false,
        createdAt,
      }),
    };
    const redis = { publish: jest.fn().mockResolvedValue(1) };

    const result = await dispatchOutboxEvent(
      prisma,
      {},
      {
        id: '22222222-2222-4222-8222-222222222222',
        idempotencyKey: 'notification-1',
        eventType: 'collaboration.side_effect',
        attemptsMade: 1,
        payload: {
          kind: 'notification.create',
          userId: 'user-1',
          notificationType: 'invite',
          title: 'Invite accepted',
          data: { inviteId: 'invite-1' },
        },
      },
      {
        sideEffects: {
          prisma: prisma as Required<Pick<PrismaLike, 'notification'>>,
          redis,
        },
      }
    );

    expect(result).toBe('published');
    expect(prisma.notification!.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: '22222222-2222-4222-8222-222222222222' },
        create: expect.objectContaining({
          id: '22222222-2222-4222-8222-222222222222',
          userId: 'user-1',
        }),
        update: {},
      })
    );
    expect(redis.publish).toHaveBeenCalledWith(
      'notifications:user-1',
      expect.stringContaining('"notificationType":"invite"')
    );
  });

  it('emits dispatch metrics for published, retry, and dead-letter outcomes', async () => {
    const prisma = makePrismaMock();
    prisma.outboxEvent.findFirst
      .mockResolvedValueOnce({ id: 'event-1' })
      .mockResolvedValueOnce({ id: 'event-2' })
      .mockResolvedValueOnce({ id: 'event-3' })
      .mockResolvedValueOnce(null);
    prisma.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
    prisma.outboxEvent.findUnique
      .mockResolvedValueOnce({
        id: 'event-1',
        idempotencyKey: 'task-1',
        eventType: 'bullmq.queue.publish',
        attemptsMade: 1,
        payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
          task_row_id: 'task-1',
        }),
      })
      .mockResolvedValueOnce({
        id: 'event-2',
        idempotencyKey: 'task-2',
        eventType: 'bullmq.queue.publish',
        attemptsMade: 1,
        payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
          task_row_id: 'task-2',
        }),
      })
      .mockResolvedValueOnce({
        id: 'event-3',
        idempotencyKey: 'task-3',
        eventType: 'bullmq.queue.publish',
        attemptsMade: 2,
        payload: buildQueueOutboxPayload('research-tasks', 'process-task', {
          task_row_id: 'task-3',
        }),
      });
    const queue = {
      add: jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Redis down'))
        .mockRejectedValueOnce(new Error('Redis down')),
    };
    const metrics = { increment: jest.fn() };

    const result = await dispatchOutboxBatch({
      prisma: prisma as unknown as PrismaLike,
      queues: { 'research-tasks': queue as unknown as Queue },
      batchSize: 5,
      maxAttempts: 2,
      metrics,
    });

    expect(result).toMatchObject({
      processed: 3,
      published: 1,
      retryScheduled: 1,
      deadLetter: 1,
    });
    expect(metrics.increment).toHaveBeenCalledWith(
      'outbox_event_dispatch_total',
      {
        queue_name: 'research-tasks',
        event_type: 'bullmq.queue.publish',
        status: 'published',
      }
    );
    expect(metrics.increment).toHaveBeenCalledWith(
      'outbox_event_dispatch_total',
      {
        queue_name: 'research-tasks',
        event_type: 'bullmq.queue.publish',
        status: 'retry_scheduled',
      }
    );
    expect(metrics.increment).toHaveBeenCalledWith(
      'outbox_event_dispatch_total',
      {
        queue_name: 'research-tasks',
        event_type: 'bullmq.queue.publish',
        status: 'dead_letter',
      }
    );
  });
});

describe('Step 18 — outbox dispatch chaos simulation', () => {
  it('keeps BullMQ publish options intact when Redis enqueue fails and the event is retried', async () => {
    const prisma = makePrismaMock();
    const queue = {
      add: jest.fn().mockRejectedValue(new Error('Redis enqueue failed')),
    };
    const payload = buildQueueOutboxPayload(
      'research-tasks',
      'process-task',
      {
        task_row_id: 'task-1',
        tenant_id: 'tenant-a',
        tenant_tier: 'enterprise',
        queue_priority: 1,
      },
      {
        jobId: 'task-1',
        attempts: 5,
        priority: 1,
      }
    );

    const result = await dispatchOutboxEvent(
      prisma as unknown as PrismaLike,
      { 'research-tasks': queue as unknown as Queue },
      {
        id: 'event-1',
        idempotencyKey: 'task-1',
        eventType: 'bullmq.queue.publish',
        attemptsMade: 1,
        payload,
      },
      { maxAttempts: 3, baseBackoffMs: 1000 }
    );

    expect(result).toBe('retry_scheduled');
    expect(queue.add).toHaveBeenCalledWith(
      'process-task',
      payload.data,
      payload.options
    );
    expect(prisma.outboxEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'event-1' },
        data: expect.objectContaining({
          status: 'failed',
          lastError: 'Redis enqueue failed',
          nextAttemptAt: expect.any(Date),
        }),
      })
    );
  });
});
