import { BillingSchedulerService } from './billing-scheduler.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { AuthService } from '../../auth/auth.service';

// Surfaces the private sweep exercised directly without leaking `any`.
type BillingSchedulerInternals = {
  processExpiredSubscriptions(): Promise<void>;
};

describe('BillingSchedulerService', () => {
  let prisma: {
    subscription: { findMany: jest.Mock; update: jest.Mock };
    billingAuditEvent: { create: jest.Mock };
  };
  let redis: { delete: jest.Mock };
  let auth: { revokeAllRefreshTokens: jest.Mock };
  let service: BillingSchedulerService;
  const internals = () => service as unknown as BillingSchedulerInternals;

  beforeEach(() => {
    prisma = {
      subscription: {
        findMany: jest.fn(),
        update: jest.fn(),
      },
      billingAuditEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    redis = { delete: jest.fn().mockResolvedValue(undefined) };
    auth = { revokeAllRefreshTokens: jest.fn().mockResolvedValue(undefined) };
    service = new BillingSchedulerService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      auth as unknown as AuthService
    );
  });

  it('downgrades expired period-end cancellations and revokes refresh tokens', async () => {
    prisma.subscription.findMany.mockResolvedValue([
      { id: 'sub-1', userId: 'user-1', tier: 'basic', status: 'active' },
    ]);
    prisma.subscription.update.mockResolvedValue({ id: 'sub-1' });

    await internals().processExpiredSubscriptions();

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'sub-1' },
      data: {
        tier: 'free',
        status: 'cancelled',
        cancelAtPeriodEnd: false,
      },
    });
    expect(auth.revokeAllRefreshTokens).toHaveBeenCalledWith('user-1');
    expect(redis.delete).toHaveBeenCalledWith('user:user-1:tier');
    expect(prisma.billingAuditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'period_end_downgrade',
          oldTier: 'basic',
          newTier: 'free',
        }),
      })
    );
  });

  it('does nothing when no expired subscriptions exist', async () => {
    prisma.subscription.findMany.mockResolvedValue([]);

    await internals().processExpiredSubscriptions();

    expect(prisma.subscription.update).not.toHaveBeenCalled();
    expect(auth.revokeAllRefreshTokens).not.toHaveBeenCalled();
  });

  it('logs scheduler errors without throwing', async () => {
    prisma.subscription.findMany.mockRejectedValue(new Error('db offline'));

    await expect(
      internals().processExpiredSubscriptions()
    ).resolves.toBeUndefined();
  });

  it('starts and clears the periodic interval', async () => {
    prisma.subscription.findMany.mockResolvedValue([]);
    let intervalCallback: (() => void) | undefined;
    const interval = { interval: true };
    const setIntervalSpy = jest
      .spyOn(global, 'setInterval')
      .mockImplementation((callback: () => void) => {
        intervalCallback = callback;
        return interval as unknown as NodeJS.Timeout;
      });
    const clearIntervalSpy = jest
      .spyOn(global, 'clearInterval')
      .mockImplementation();

    await service.onModuleInit();
    intervalCallback?.();
    service.onModuleDestroy();
    service.onModuleDestroy();

    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(clearIntervalSpy).toHaveBeenCalledWith(interval);

    setIntervalSpy.mockRestore();
    clearIntervalSpy.mockRestore();
  });
});
