const prismaMock = {};
const redisConnectionMock = {};
const queueAddMock = jest.fn();
const dispatchOutboxBatchMock = jest.fn();

jest.mock('@workers/shared/dependencies', () => ({
  getWorkerPrisma: jest.fn(() => prismaMock),
  getWorkerRedisConnection: jest.fn(() => redisConnectionMock),
}));

jest.mock('@workers/shared/logger', () => ({
  createLogger: jest.fn(() => ({
    info: jest.fn(),
  })),
}));

jest.mock('@workers/shared/metrics', () => ({
  metrics: {
    increment: jest.fn(),
  },
}));

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation((name: string) => ({
    name,
    add: queueAddMock,
  })),
}));

jest.mock('@backend/common/outbox/outbox-events', () => ({
  dispatchOutboxBatch: dispatchOutboxBatchMock,
}));

import { metrics } from '@workers/shared/metrics';

import { processOutboxDispatch } from './outbox-dispatcher.processor';

describe('processOutboxDispatch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.OUTBOX_DISPATCH_BATCH_SIZE;
    delete process.env.OUTBOX_MAX_ATTEMPTS;
    delete process.env.OUTBOX_BACKOFF_DELAY_MS;
    delete process.env.OUTBOX_STALE_PUBLISHING_MS;
    dispatchOutboxBatchMock.mockResolvedValue({
      processed: 1,
      published: 1,
      retryScheduled: 0,
      deadLetter: 0,
    });
  });

  it('dispatches due outbox rows with all queue mappings and recovery options', async () => {
    process.env.OUTBOX_MAX_ATTEMPTS = '7';
    process.env.OUTBOX_BACKOFF_DELAY_MS = '1000';
    process.env.OUTBOX_STALE_PUBLISHING_MS = '120000';

    const result = await processOutboxDispatch({ id: 'job-1', data: { batch_size: 3 } } as any);

    expect(result).toEqual({
      processed: 1,
      published: 1,
      retryScheduled: 0,
      deadLetter: 0,
    });
    expect(dispatchOutboxBatchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prisma: prismaMock,
        queues: expect.objectContaining({
          'research-submissions': expect.any(Object),
          'research-tasks': expect.any(Object),
          'research-synthesis': expect.any(Object),
          'research-refinements': expect.any(Object),
          'pdf-generation': expect.any(Object),
          'embeddings-generate': expect.any(Object),
        }),
        batchSize: 3,
        maxAttempts: 7,
        baseBackoffMs: 1000,
        stalePublishingAfterMs: 120000,
        metrics,
      }),
    );
  });

  it('uses conservative dispatcher defaults when env and job overrides are absent', async () => {
    await processOutboxDispatch({ id: 'job-2', data: {} } as any);

    expect(dispatchOutboxBatchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        batchSize: 25,
        maxAttempts: 5,
        baseBackoffMs: 30_000,
        stalePublishingAfterMs: 5 * 60_000,
      }),
    );
  });
});
