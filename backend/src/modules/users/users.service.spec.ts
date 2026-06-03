import { Logger, UnauthorizedException } from '@nestjs/common';
import { UsersService } from './users.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RetentionQueue } from '../../common/queues/retention.queue';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

describe('UsersService', () => {
  let service: UsersService;
  let prisma: {
    user: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let tx: {
    user: { update: jest.Mock };
    refreshToken: { updateMany: jest.Mock };
  };
  let add: jest.Mock;
  let retentionQueue: { cleanupQueue: { add: jest.Mock } };

  beforeEach(() => {
    tx = {
      user: { update: jest.fn().mockResolvedValue(undefined) },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    prisma = {
      user: { findUnique: jest.fn() },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx)
      ),
    };
    add = jest.fn().mockResolvedValue(undefined);
    retentionQueue = { cleanupQueue: { add } };

    service = new UsersService(
      prisma as unknown as PrismaService,
      retentionQueue as unknown as RetentionQueue
    );
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('deleteAccount', () => {
    it('should_throw_unauthorized_when_user_not_found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.deleteAccount('missing')).rejects.toBeInstanceOf(
        UnauthorizedException
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(add).not.toHaveBeenCalled();
    });

    it('should_only_select_id_and_status_when_loading_the_user', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'active' });

      await service.deleteAccount('u1');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'u1' },
        select: { id: true, status: true },
      });
    });

    it('should_return_already_deleted_without_side_effects_when_status_is_deleted', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'deleted' });

      const result = await service.deleteAccount('u1');

      expect(result).toEqual({
        status: 'already_deleted',
        message: 'Account is already deleted.',
        hard_delete_after_days: 30,
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(add).not.toHaveBeenCalled();
    });

    it('should_scrub_pii_and_revoke_tokens_when_active', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'active' });

      await service.deleteAccount('u1');

      expect(tx.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'u1' },
          data: expect.objectContaining({
            status: 'deleted',
            email: 'deleted_u1@deleted.local',
            firstName: 'Deleted User',
            lastName: null,
            passwordHash: null,
            deletedAt: expect.any(Date),
          }),
        })
      );
      expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('should_enqueue_only_the_delayed_hard_delete_with_fixed_jobid_when_active', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'active' });

      await service.deleteAccount('u1');

      expect(add).toHaveBeenCalledTimes(1);
      expect(add).toHaveBeenCalledWith(
        'cleanup-user-hard-delete',
        expect.objectContaining({
          mode: 'user',
          user_id: 'u1',
          hard_delete: true,
        }),
        { jobId: 'retention-hard-delete-u1', delay: THIRTY_DAYS_MS }
      );
    });

    it('should_not_enqueue_a_redundant_immediate_soft_delete_job', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'active' });

      await service.deleteAccount('u1');

      expect(add).not.toHaveBeenCalledWith(
        'cleanup-user',
        expect.anything(),
        expect.anything()
      );
    });

    it('should_return_queued_with_day_count_interpolated_from_the_constant', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'active' });

      const result = await service.deleteAccount('u1');

      expect(result).toEqual({
        status: 'queued',
        message:
          'Account deletion queued successfully. Data will be permanently removed after 30 days.',
        hard_delete_after_days: 30,
      });
    });

    it('should_still_resolve_queued_when_enqueue_fails_because_backstop_reconciles', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'active' });
      add.mockRejectedValue(new Error('redis down'));

      const result = await service.deleteAccount('u1');

      expect(result.status).toBe('queued');
      expect(tx.user.update).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('u1'),
        expect.any(String)
      );
    });

    it('should_log_stringified_reason_when_enqueue_rejects_with_a_non_error', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'active' });
      add.mockRejectedValue('boom');

      const result = await service.deleteAccount('u1');

      expect(result.status).toBe('queued');
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('u1'),
        'boom'
      );
    });
  });
});
