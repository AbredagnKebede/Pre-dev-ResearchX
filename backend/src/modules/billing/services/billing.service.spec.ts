import { BillingService } from './billing.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { AuthService } from '../../auth/auth.service';
import { BillingProvider } from '../interfaces/billing-provider.interface';

describe('BillingService', () => {
  let service: BillingService;
  let prisma: {
    subscription: {
      findFirst: jest.Mock;
      update: jest.Mock;
      create: jest.Mock;
    };
  };
  let redisService: {
    delete: jest.Mock;
    get: jest.Mock;
    set: jest.Mock;
  };
  let authService: {
    revokeAllRefreshTokens: jest.Mock;
  };
  let billingProvider: {
    getSubscription: jest.Mock;
    createSubscription: jest.Mock;
    updateSubscription: jest.Mock;
    cancelSubscription: jest.Mock;
    getInvoices: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      subscription: {
        findFirst: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
      },
    };

    redisService = {
      delete: jest.fn().mockResolvedValue(undefined),
      get: jest.fn(),
      set: jest.fn(),
    };

    authService = {
      revokeAllRefreshTokens: jest.fn().mockResolvedValue(undefined),
    };

    billingProvider = {
      getSubscription: jest.fn(),
      createSubscription: jest.fn(),
      updateSubscription: jest.fn(),
      cancelSubscription: jest.fn(),
      getInvoices: jest.fn(),
    };

    service = new BillingService(
      billingProvider as unknown as BillingProvider,
      prisma as unknown as PrismaService,
      redisService as unknown as RedisService,
      authService as unknown as AuthService,
    );
  });

  it('revokes refresh sessions when webhook updates a known subscription tier', async () => {
    billingProvider.getSubscription.mockResolvedValue({
      providerId: 'sub_stripe_1',
      customerId: 'cus_1',
      tier: 'premium',
      status: 'active',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
      cancelAtPeriodEnd: false,
      cancelAt: null,
      metadata: {},
    });
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'subscription-1',
      userId: 'user-1',
      stripeCustomerId: 'cus_old',
      currentPeriodStart: null,
      currentPeriodEnd: null,
    });
    prisma.subscription.update.mockResolvedValue(undefined);

    await service.handleSubscriptionUpdate(
      'sub_stripe_1',
      'premium',
      'active',
      { customerId: 'cus_1' },
    );

    expect(prisma.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'subscription-1' },
        data: expect.objectContaining({
          tier: 'premium',
          status: 'active',
        }),
      }),
    );
    expect(authService.revokeAllRefreshTokens).toHaveBeenCalledWith('user-1');
    expect(redisService.delete).toHaveBeenCalledWith('user:user-1:tier');
  });

  it('revokes refresh sessions when subscription is deleted', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'subscription-2',
      userId: 'user-2',
    });
    prisma.subscription.update.mockResolvedValue(undefined);

    await service.handleSubscriptionDeleted('sub_stripe_deleted');

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'subscription-2' },
      data: { tier: 'free', status: 'cancelled' },
    });
    expect(authService.revokeAllRefreshTokens).toHaveBeenCalledWith('user-2');
    expect(redisService.delete).toHaveBeenCalledWith('user:user-2:tier');
  });
});
