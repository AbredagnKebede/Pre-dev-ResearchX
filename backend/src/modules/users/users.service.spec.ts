import { UnauthorizedException } from '@nestjs/common';
import { UsersService } from './users.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RetentionQueue } from '../../common/queues/retention.queue';

describe('UsersService', () => {
  let service: UsersService;
  let prisma: {
    user: {
      findUnique: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let retentionQueue: {
    cleanupQueue: {
      add: jest.Mock;
    };
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    retentionQueue = {
      cleanupQueue: {
        add: jest.fn().mockResolvedValue(undefined),
      },
    };

    service = new UsersService(
      prisma as unknown as PrismaService,
      retentionQueue as unknown as RetentionQueue,
    );
  });

  it('soft-deletes account and enqueues retention cleanup jobs', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      status: 'active',
      email: 'user@example.com',
      firstName: 'First',
      lastName: 'Last',
      passwordHash: 'hashed-password',
    });

    const tx = {
      user: {
        update: jest.fn().mockResolvedValue(undefined),
      },
      refreshToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (transactionClient: typeof tx) => Promise<void>) =>
        callback(tx),
    );

    const result = await service.deleteAccount('user-1');

    expect(result).toEqual({
      status: 'queued',
      message:
        'Account deletion queued successfully. Data will be permanently removed after 30 days.',
      hard_delete_after_days: 30,
    });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: expect.objectContaining({
          status: 'deleted',
          email: 'deleted_user-1@deleted.local',
          firstName: 'Deleted User',
          lastName: null,
          passwordHash: null,
          deletedAt: expect.any(Date),
        }),
      }),
    );
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });
    expect(retentionQueue.cleanupQueue.add).toHaveBeenNthCalledWith(
      1,
      'cleanup-user',
      expect.objectContaining({
        mode: 'user',
        user_id: 'user-1',
        hard_delete: false,
      }),
      {
        jobId: 'retention-soft-delete-user-1',
      },
    );
    expect(retentionQueue.cleanupQueue.add).toHaveBeenNthCalledWith(
      2,
      'cleanup-user-hard-delete',
      expect.objectContaining({
        mode: 'user',
        user_id: 'user-1',
        hard_delete: true,
      }),
      {
        jobId: 'retention-hard-delete-user-1',
        delay: 30 * 24 * 60 * 60 * 1000,
      },
    );
  });

  it('returns early when account is already deleted', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      status: 'deleted',
    });

    const result = await service.deleteAccount('user-1');

    expect(result).toEqual({
      status: 'already_deleted',
      message: 'Account is already deleted.',
      hard_delete_after_days: 30,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(retentionQueue.cleanupQueue.add).not.toHaveBeenCalled();
  });

  it('throws when user does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.deleteAccount('missing-user')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(retentionQueue.cleanupQueue.add).not.toHaveBeenCalled();
  });
});
