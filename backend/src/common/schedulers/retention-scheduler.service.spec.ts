import { RetentionQueue } from '../queues/retention.queue';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

import { RetentionSchedulerService } from './retention-scheduler.service';
import { retentionSchedulerMetrics } from './retention-scheduler.metrics';

describe('RetentionSchedulerService', () => {
  let cleanupQueue: {
    getRepeatableJobs: jest.Mock;
    removeRepeatableByKey: jest.Mock;
    add: jest.Mock;
  };
  let prisma: {
    user: { findMany: jest.Mock };
  };
  let redisClient: {
    set: jest.Mock;
    eval: jest.Mock;
  };
  let service: RetentionSchedulerService;

  beforeEach(() => {
    jest.useFakeTimers();
    cleanupQueue = {
      getRepeatableJobs: jest.fn().mockResolvedValue([]),
      removeRepeatableByKey: jest.fn().mockResolvedValue(undefined),
      add: jest.fn().mockResolvedValue(undefined),
    };
    prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    redisClient = {
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
    };
    service = new RetentionSchedulerService(
      { cleanupQueue } as unknown as RetentionQueue,
      prisma as unknown as PrismaService,
      { getClient: () => redisClient } as unknown as RedisService
    );
    retentionSchedulerMetrics.resetForTest();
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  it('registers daily tier jobs and runs the backstop only when the Redis lock is acquired', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 'user-1' }]);

    await service.onModuleInit();

    expect(redisClient.set).toHaveBeenCalledWith(
      'retention:scheduler:leader-lock',
      expect.any(String),
      'PX',
      5 * 60 * 1000,
      'NX'
    );
    expect(cleanupQueue.add).toHaveBeenCalledWith(
      'retention-batch-cleanup',
      expect.objectContaining({ mode: 'batch', tier: 'free' }),
      expect.objectContaining({ jobId: 'retention-batch-free' })
    );
    expect(cleanupQueue.add).toHaveBeenCalledWith(
      'cleanup-user-hard-delete-backstop',
      expect.objectContaining({
        job_id: 'retention-hard-delete-backstop-user-1',
        user_id: 'user-1',
        hard_delete: true,
      }),
      { jobId: 'retention-hard-delete-backstop-user-1' }
    );
    expect(retentionSchedulerMetrics.snapshot()).toMatchObject({
      'retention_scheduler_lock_total{result="acquired"}': 1,
      retention_hard_delete_backlog: 1,
    });
  });

  it('skips scheduler mutation when another instance owns the lock', async () => {
    redisClient.set.mockResolvedValue(null);

    await service.onModuleInit();

    expect(cleanupQueue.add).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(retentionSchedulerMetrics.snapshot()).toMatchObject({
      'retention_scheduler_lock_total{result="skipped"}': 1,
    });
  });

  it('does not remove and re-add existing repeatable jobs when schedule is unchanged', async () => {
    cleanupQueue.getRepeatableJobs.mockResolvedValue([
      {
        id: 'retention-batch-free',
        key: 'free-key',
        pattern: '0 2 * * *',
        tz: 'UTC',
      },
      {
        id: 'retention-batch-basic',
        key: 'basic-key',
        pattern: '0 2 * * *',
        tz: 'UTC',
      },
      {
        id: 'retention-batch-premium',
        key: 'premium-key',
        pattern: '0 2 * * *',
        tz: 'UTC',
      },
    ]);

    await service.onModuleInit();

    expect(cleanupQueue.removeRepeatableByKey).not.toHaveBeenCalled();
    expect(cleanupQueue.add).not.toHaveBeenCalledWith(
      'retention-batch-cleanup',
      expect.anything(),
      expect.anything()
    );
  });

  it('replaces repeatable jobs when the registered schedule changed', async () => {
    cleanupQueue.getRepeatableJobs.mockResolvedValue([
      {
        id: 'retention-batch-free',
        key: 'free-key',
        pattern: '0 1 * * *',
        tz: 'UTC',
      },
    ]);

    await service.onModuleInit();

    expect(cleanupQueue.removeRepeatableByKey).toHaveBeenCalledWith('free-key');
    expect(cleanupQueue.add).toHaveBeenCalledWith(
      'retention-batch-cleanup',
      expect.objectContaining({ mode: 'batch', tier: 'free' }),
      expect.objectContaining({ jobId: 'retention-batch-free' })
    );
  });

  it('runs the daily backstop through the scheduler lock and clears timers on destroy', async () => {
    await service.onModuleInit();
    cleanupQueue.add.mockClear();

    jest.runOnlyPendingTimers();
    await Promise.resolve();

    expect(redisClient.set).toHaveBeenCalledWith(
      'retention:scheduler:leader-lock',
      expect.any(String),
      'PX',
      5 * 60 * 1000,
      'NX'
    );

    service.onModuleDestroy();
    expect(() => jest.runOnlyPendingTimers()).not.toThrow();
  });

  it('logs initialization failures without throwing', async () => {
    redisClient.set.mockRejectedValueOnce(new Error('Redis unavailable'));

    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });
});
