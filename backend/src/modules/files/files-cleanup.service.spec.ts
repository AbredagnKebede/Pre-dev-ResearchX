import { FilesCleanupService } from './files-cleanup.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { S3Service } from '../../common/s3/s3.service';
import { RedisService } from '../../common/redis/redis.service';

describe('FilesCleanupService', () => {
  let prisma: {
    attachment: {
      findMany: jest.Mock;
      updateMany: jest.Mock;
    };
  };
  let s3: { deleteFile: jest.Mock };
  let redisClient: { set: jest.Mock; eval: jest.Mock };
  let service: FilesCleanupService;

  beforeEach(() => {
    jest.useFakeTimers();
    prisma = {
      attachment: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    s3 = { deleteFile: jest.fn().mockResolvedValue(undefined) };
    redisClient = {
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
    };
    service = new FilesCleanupService(
      prisma as unknown as PrismaService,
      s3 as unknown as S3Service,
      { getClient: () => redisClient } as unknown as RedisService
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  it('marks stale pending attachments failed and deletes their S3 objects', async () => {
    prisma.attachment.findMany.mockResolvedValue([
      {
        id: 'attachment-1',
        s3Key: 'attachments/project-1/file.pdf',
        uploadedBy: 'user-1',
        researchProjectId: 'project-1',
      },
    ]);

    const result = await service.cleanupStalePendingUploads();

    expect(prisma.attachment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'pending',
          createdAt: { lte: expect.any(Date) },
        }),
        take: 100,
        orderBy: { createdAt: 'asc' },
      })
    );
    expect(prisma.attachment.updateMany).toHaveBeenCalledWith({
      where: { id: 'attachment-1', status: 'pending' },
      data: { status: 'failed' },
    });
    expect(s3.deleteFile).toHaveBeenCalledWith(
      'attachments/project-1/file.pdf'
    );
    expect(result).toEqual({ scanned: 1, markedFailed: 1, s3Deleted: 1 });
  });

  it('is idempotent when another process already changed the attachment status', async () => {
    prisma.attachment.findMany.mockResolvedValue([
      {
        id: 'attachment-1',
        s3Key: 'attachments/project-1/file.pdf',
        uploadedBy: 'user-1',
        researchProjectId: 'project-1',
      },
    ]);
    prisma.attachment.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.cleanupStalePendingUploads();

    expect(s3.deleteFile).not.toHaveBeenCalled();
    expect(result).toEqual({ scanned: 1, markedFailed: 0, s3Deleted: 0 });
  });

  it('does not roll back failed status when S3 deletion fails', async () => {
    prisma.attachment.findMany.mockResolvedValue([
      {
        id: 'attachment-1',
        s3Key: 'attachments/project-1/file.pdf',
        uploadedBy: null,
        researchProjectId: 'project-1',
      },
    ]);
    s3.deleteFile.mockRejectedValue(new Error('S3 unavailable'));

    const result = await service.cleanupStalePendingUploads();

    expect(result).toEqual({ scanned: 1, markedFailed: 1, s3Deleted: 0 });
  });

  it('stringifies non-Error reasons when S3 deletion fails', async () => {
    prisma.attachment.findMany.mockResolvedValue([
      {
        id: 'attachment-1',
        s3Key: 'attachments/project-1/file.pdf',
        uploadedBy: null,
        researchProjectId: 'project-1',
      },
    ]);
    s3.deleteFile.mockRejectedValue('s3-string-failure');

    const result = await service.cleanupStalePendingUploads();

    expect(result).toEqual({ scanned: 1, markedFailed: 1, s3Deleted: 0 });
  });

  it('runs cleanup behind a Redis lock and clears its interval on destroy', async () => {
    await service.onModuleInit();

    expect(redisClient.set).toHaveBeenCalledWith(
      'files:stale-pending-cleanup:lock',
      expect.any(String),
      'EX',
      3600,
      'NX'
    );
    expect(redisClient.eval).toHaveBeenCalled();

    jest.advanceTimersByTime(3600 * 1000);
    await Promise.resolve();
    expect(redisClient.set).toHaveBeenCalledTimes(2);

    service.onModuleDestroy();
    service.onModuleDestroy();
  });

  it('logs cleanup failures and still releases the Redis lock', async () => {
    prisma.attachment.findMany.mockRejectedValue(new Error('DB unavailable'));

    await service.onModuleInit();

    expect(redisClient.eval).toHaveBeenCalled();

    prisma.attachment.findMany.mockRejectedValueOnce('DB unavailable');
    await service.onModuleInit();
    expect(redisClient.eval).toHaveBeenCalledTimes(2);
  });

  it('skips cleanup when another instance owns the lock', async () => {
    redisClient.set.mockResolvedValue(null);

    await service.onModuleInit();

    expect(prisma.attachment.findMany).not.toHaveBeenCalled();
  });

  it('does not fail module startup when Redis lock acquisition is unavailable', async () => {
    redisClient.set.mockRejectedValue(new Error('Redis unavailable'));

    await expect(service.onModuleInit()).resolves.toBeUndefined();

    expect(prisma.attachment.findMany).not.toHaveBeenCalled();

    redisClient.set.mockRejectedValueOnce('Redis unavailable');
    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });

  it('does not fail cleanup when Redis lock release fails', async () => {
    redisClient.eval.mockRejectedValue(new Error('Redis eval failed'));

    await expect(service.onModuleInit()).resolves.toBeUndefined();

    expect(prisma.attachment.findMany).toHaveBeenCalled();

    redisClient.eval.mockRejectedValueOnce('Redis eval failed');
    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });
});
