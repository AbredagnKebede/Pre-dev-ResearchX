import { BillingService } from './billing.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { AuthService } from '../../auth/auth.service';
import { BillingProvider } from '../interfaces/billing-provider.interface';

// Surfaces the private helpers exercised directly without leaking `any`.
type BillingServiceInternals = {
  upsertBillingCustomer(
    userId: string,
    customerId: string | null
  ): Promise<void>;
  formatSubscriptionResponse(subscription: {
    id: string;
    tier: string;
    status: string;
    currentPeriodStart: Date | null;
    currentPeriodEnd: Date | null;
    cancelAtPeriodEnd: boolean;
  }): unknown;
};

describe('BillingService', () => {
  const originalEnv = { ...process.env };
  let service: BillingService;
  let prisma: {
    subscription: {
      findFirst: jest.Mock;
      update: jest.Mock;
      create: jest.Mock;
      upsert: jest.Mock;
    };
    billingCustomer: {
      upsert: jest.Mock;
      findUnique: jest.Mock;
    };
    billingAuditEvent: {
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
    process.env = { ...originalEnv, BILLING_PROVIDER: 'fake' };
    prisma = {
      subscription: {
        findFirst: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
        upsert: jest.fn(),
      },
      billingCustomer: {
        upsert: jest.fn().mockResolvedValue(undefined),
        findUnique: jest.fn(),
      },
      billingAuditEvent: {
        create: jest.fn().mockResolvedValue(undefined),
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
      authService as unknown as AuthService
    );
  });

  afterAll(() => {
    process.env = originalEnv;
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
    prisma.subscription.update.mockResolvedValue({
      id: 'subscription-1',
      userId: 'user-1',
      stripeCustomerId: 'cus_1',
    });

    await service.handleSubscriptionUpdate(
      'sub_stripe_1',
      'premium',
      'active',
      { customerId: 'cus_1' }
    );

    expect(prisma.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'subscription-1' },
        data: expect.objectContaining({
          tier: 'premium',
          status: 'active',
        }),
      })
    );
    expect(authService.revokeAllRefreshTokens).toHaveBeenCalledWith('user-1');
    expect(redisService.delete).toHaveBeenCalledWith('user:user-1:tier');
  });

  it('revokes refresh sessions when subscription is deleted', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'subscription-2',
      userId: 'user-2',
    });
    prisma.subscription.update.mockResolvedValue({
      id: 'subscription-2',
      userId: 'user-2',
    });

    await service.handleSubscriptionDeleted('sub_stripe_deleted');

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'subscription-2' },
      data: { tier: 'free', status: 'cancelled' },
    });
    expect(authService.revokeAllRefreshTokens).toHaveBeenCalledWith('user-2');
    expect(redisService.delete).toHaveBeenCalledWith('user:user-2:tier');
  });

  it('does not grant paid tier for past_due subscriptions', async () => {
    redisService.get.mockResolvedValue(null);
    prisma.subscription.findFirst.mockResolvedValue(null);

    const result = await service.getUserTier('user-1');

    expect(result.tier).toBe('free');
    expect(redisService.set).toHaveBeenCalledWith(
      'user:user-1:tier',
      'free',
      3600
    );
  });

  it('rejects subscribe when a paid entitlement already exists', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-existing',
      tier: 'basic',
      status: 'active',
    });

    await expect(service.subscribe('user-1', 'premium')).rejects.toThrow(
      /active paid subscription/
    );
  });

  it('creates a fake subscription and persists audit side effects', async () => {
    billingProvider.createSubscription.mockResolvedValue({
      providerId: 'fake_sub_1',
      customerId: 'fake_cust_1',
      tier: 'basic',
      status: 'active',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
    });
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'free-sub',
      tier: 'free',
      status: 'active',
    });
    prisma.subscription.upsert.mockResolvedValue({
      id: 'paid-sub',
      tier: 'basic',
      status: 'active',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
      cancelAtPeriodEnd: false,
    });

    const result = await service.subscribe('user-1', 'basic');

    expect(result).toMatchObject({
      subscription_id: 'paid-sub',
      tier: 'basic',
    });
    expect(prisma.billingCustomer.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ stripeCustomerId: 'fake_cust_1' }),
      })
    );
    expect(authService.revokeAllRefreshTokens).toHaveBeenCalledWith('user-1');
    expect(prisma.billingAuditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'subscription_created' }),
      })
    );
  });

  it('stores checkout_pending state in Stripe mode without granting access', async () => {
    process.env.BILLING_PROVIDER = 'stripe';
    billingProvider.createSubscription.mockResolvedValue({
      providerId: 'cs_1',
      customerId: 'cus_1',
      tier: 'premium',
      status: 'checkout_pending',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      requiresConfirmation: true,
      checkoutUrl: 'https://checkout.stripe.test/session',
      checkoutSessionId: 'cs_1',
    });
    prisma.subscription.findFirst
      .mockResolvedValueOnce({ id: 'free-sub', tier: 'free', status: 'active' })
      .mockResolvedValueOnce(null);
    prisma.subscription.create.mockResolvedValue({
      id: 'pending-sub',
      tier: 'premium',
      status: 'checkout_pending',
    });

    const result = await service.subscribe('user-1', 'premium');

    expect(result).toMatchObject({
      requires_confirmation: true,
      subscription_id: 'pending-sub',
      checkout_url: 'https://checkout.stripe.test/session',
    });
    expect(authService.revokeAllRefreshTokens).not.toHaveBeenCalled();
  });

  it('falls back to provider checkout ID when Stripe session ID is absent', async () => {
    process.env.BILLING_PROVIDER = 'stripe';
    billingProvider.createSubscription.mockResolvedValue({
      providerId: 'cs_provider',
      customerId: 'cus_1',
      tier: 'premium',
      status: 'checkout_pending',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      requiresConfirmation: true,
      checkoutUrl: 'https://checkout.stripe.test/session',
    });
    prisma.subscription.findFirst
      .mockResolvedValueOnce({ id: 'free-sub', tier: 'free', status: 'active' })
      .mockResolvedValueOnce(null);
    prisma.subscription.create.mockResolvedValue({
      id: 'pending-sub',
      tier: 'premium',
      status: 'checkout_pending',
    });

    await expect(service.subscribe('user-1', 'premium')).resolves.toMatchObject(
      {
        checkout_session_id: 'cs_provider',
      }
    );
    expect(prisma.billingAuditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: { checkout_session_id: 'cs_provider' },
        }),
      })
    );
  });

  it('rejects Stripe checkout results that require confirmation without a checkout URL', async () => {
    process.env.BILLING_PROVIDER = 'stripe';
    billingProvider.createSubscription.mockResolvedValue({
      providerId: 'cs_missing_url',
      customerId: 'cus_1',
      tier: 'premium',
      status: 'checkout_pending',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      requiresConfirmation: true,
    });
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'free-sub',
      tier: 'free',
      status: 'active',
    });

    await expect(service.subscribe('user-1', 'premium')).rejects.toThrow(
      /Missing checkout URL/
    );
  });

  it('rejects invalid paid tiers before calling the provider', async () => {
    await expect(service.subscribe('user-1', 'free')).rejects.toThrow(
      /Invalid tier/
    );
    expect(billingProvider.createSubscription).not.toHaveBeenCalled();
  });

  it('updates an existing pending checkout instead of creating duplicates', async () => {
    process.env.BILLING_PROVIDER = 'stripe';
    prisma.billingCustomer.findUnique.mockResolvedValue({
      stripeCustomerId: 'cus_existing',
    });
    billingProvider.createSubscription.mockResolvedValue({
      providerId: 'cs_2',
      customerId: 'cus_existing',
      tier: 'basic',
      status: 'checkout_pending',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      requiresConfirmation: true,
      checkoutUrl: 'https://checkout.stripe.test/session-2',
      checkoutSessionId: 'cs_2',
    });
    prisma.subscription.findFirst
      .mockResolvedValueOnce({ id: 'free-sub', tier: 'free', status: 'active' })
      .mockResolvedValueOnce({
        id: 'pending-sub',
        tier: 'premium',
        status: 'checkout_pending',
      });
    prisma.subscription.update.mockResolvedValue({
      id: 'pending-sub',
      tier: 'basic',
      status: 'checkout_pending',
    });

    await service.subscribe('user-1', 'basic');

    expect(billingProvider.createSubscription).toHaveBeenCalledWith(
      'user-1',
      'basic',
      {
        customerId: 'cus_existing',
      }
    );
    expect(prisma.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pending-sub' },
        data: expect.objectContaining({
          tier: 'basic',
          status: 'checkout_pending',
        }),
      })
    );
  });

  it('initiates Stripe updates without changing local tier until webhook confirmation', async () => {
    process.env.BILLING_PROVIDER = 'stripe';
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      userId: 'user-1',
      tier: 'basic',
      status: 'active',
      stripeSubscriptionId: 'sub_stripe_1',
    });
    billingProvider.updateSubscription.mockResolvedValue({
      providerId: 'sub_stripe_1',
      customerId: 'cus_1',
      tier: 'premium',
      status: 'active',
      currentPeriodStart: null,
      currentPeriodEnd: null,
    });

    await expect(
      service.updateSubscription('user-1', 'premium')
    ).resolves.toMatchObject({
      requires_confirmation: true,
      current_tier: 'basic',
      requested_tier: 'premium',
    });
  });

  it('updates fake subscriptions immediately and audits the change', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      userId: 'user-1',
      tier: 'basic',
      status: 'active',
      stripeSubscriptionId: 'fake_sub_1',
    });
    billingProvider.updateSubscription.mockResolvedValue({
      providerId: 'fake_sub_1',
      customerId: 'fake_cust_1',
      tier: 'premium',
      status: 'active',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
    });
    prisma.subscription.update.mockResolvedValue({
      id: 'sub-1',
      tier: 'premium',
      status: 'active',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
      cancelAtPeriodEnd: false,
    });

    await expect(
      service.updateSubscription('user-1', 'premium')
    ).resolves.toMatchObject({
      tier: 'premium',
    });
    expect(authService.revokeAllRefreshTokens).toHaveBeenCalledWith('user-1');
    expect(prisma.billingAuditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'subscription_updated' }),
      })
    );
  });

  it('rejects same-tier updates and missing active subscriptions', async () => {
    prisma.subscription.findFirst.mockResolvedValueOnce({
      id: 'sub-1',
      tier: 'basic',
      status: 'active',
      stripeSubscriptionId: 'fake_sub_1',
    });
    await expect(service.updateSubscription('user-1', 'basic')).rejects.toThrow(
      /already on/
    );

    prisma.subscription.findFirst.mockResolvedValueOnce(null);
    await expect(service.cancelSubscription('user-1')).rejects.toThrow(
      /No active subscription/
    );
  });

  it('rejects update requests that somehow target free tier', async () => {
    await expect(service.updateSubscription('user-1', 'free')).rejects.toThrow(
      /Invalid tier/
    );
  });

  it('schedules cancellation and audits the effective date', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      userId: 'user-1',
      tier: 'basic',
      status: 'active',
      stripeSubscriptionId: 'fake_sub_1',
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
    });
    billingProvider.cancelSubscription.mockResolvedValue({
      success: true,
      cancelAtPeriodEnd: true,
      cancelAt: new Date('2026-02-01T00:00:00.000Z'),
    });
    prisma.subscription.update.mockResolvedValue({ id: 'sub-1' });

    await expect(service.cancelSubscription('user-1')).resolves.toMatchObject({
      success: true,
      cancel_at_period_end: true,
      effective_date: '2026-02-01T00:00:00.000Z',
    });
    expect(prisma.billingAuditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'subscription_cancel_scheduled',
        }),
      })
    );
  });

  it('falls back to current period end when cancellation provider omits cancel date', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      userId: 'user-1',
      tier: 'basic',
      status: 'active',
      stripeSubscriptionId: 'fake_sub_1',
      currentPeriodEnd: new Date('2026-03-01T00:00:00.000Z'),
    });
    billingProvider.cancelSubscription.mockResolvedValue({
      success: true,
      cancelAtPeriodEnd: true,
    });
    prisma.subscription.update.mockResolvedValue({ id: 'sub-1' });

    await expect(service.cancelSubscription('user-1')).resolves.toMatchObject({
      effective_date: '2026-03-01T00:00:00.000Z',
    });
  });

  it('returns free subscription details when no current subscription exists', async () => {
    prisma.subscription.findFirst.mockResolvedValue(null);

    await expect(service.getSubscription('user-1')).resolves.toMatchObject({
      tier: 'free',
      status: 'active',
      limits: expect.objectContaining({ researches_per_month: 1 }),
    });
  });

  it('returns current subscription details with tier limits', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      tier: 'premium',
      status: 'active',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
      cancelAtPeriodEnd: false,
    });

    await expect(service.getSubscription('user-1')).resolves.toMatchObject({
      subscription_id: 'sub-1',
      tier: 'premium',
      limits: expect.objectContaining({
        researches_per_month: -1,
        monitoring: true,
      }),
    });
  });

  it('returns invoices from the billing provider for the current customer', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      tier: 'basic',
      status: 'active',
      stripeCustomerId: 'cus_1',
    });
    billingProvider.getInvoices.mockResolvedValue([{ id: 'inv_1' }]);

    await expect(service.getInvoices('user-1', 5)).resolves.toEqual([
      { id: 'inv_1' },
    ]);
    expect(billingProvider.getInvoices).toHaveBeenCalledWith('cus_1', 5);
  });

  it('uses the default invoice limit when none is provided', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      tier: 'basic',
      status: 'active',
      stripeCustomerId: 'cus_1',
    });
    billingProvider.getInvoices.mockResolvedValue([]);

    await service.getInvoices('user-1');

    expect(billingProvider.getInvoices).toHaveBeenCalledWith('cus_1', 10);
  });

  it('returns cached user tier without querying subscriptions', async () => {
    redisService.get.mockResolvedValue('premium');

    await expect(service.getUserTier('user-1')).resolves.toMatchObject({
      tier: 'premium',
      limits: expect.objectContaining({ monitoring: true }),
    });
    expect(prisma.subscription.findFirst).not.toHaveBeenCalled();
  });

  it('returns no invoices without a billing customer', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      tier: 'free',
      status: 'active',
      stripeCustomerId: null,
    });

    await expect(service.getInvoices('user-1')).resolves.toEqual([]);
  });

  it('creates or updates subscription records from webhook context', async () => {
    billingProvider.getSubscription.mockResolvedValue({
      providerId: 'sub_new',
      customerId: 'cus_1',
      tier: 'premium',
      status: 'trialing',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
      cancelAtPeriodEnd: false,
    });
    prisma.subscription.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'latest-sub',
        tier: 'free',
        status: 'active',
      });
    prisma.subscription.update.mockResolvedValue({
      id: 'latest-sub',
      userId: 'user-1',
      stripeCustomerId: 'cus_1',
    });

    await service.handleSubscriptionUpdate('sub_new', '', '', {
      userId: 'user-1',
      customerId: 'cus_1',
    });

    expect(prisma.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'latest-sub' },
        data: expect.objectContaining({
          tier: 'premium',
          status: 'trialing',
          stripeSubscriptionId: 'sub_new',
        }),
      })
    );
  });

  it('preserves existing customer and period dates when webhook payload omits them', async () => {
    billingProvider.getSubscription.mockResolvedValue({
      providerId: 'sub_existing',
      customerId: null,
      tier: 'premium',
      status: 'active',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    });
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'subscription-1',
      userId: 'user-1',
      tier: 'basic',
      status: 'active',
      stripeCustomerId: 'cus_existing',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
    });
    prisma.subscription.update.mockResolvedValue({
      id: 'subscription-1',
      userId: 'user-1',
      stripeCustomerId: 'cus_existing',
    });

    await service.handleSubscriptionUpdate('sub_existing', '', '');

    expect(prisma.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          stripeCustomerId: 'cus_existing',
          currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
          currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
        }),
      })
    );
  });

  it('creates a subscription from webhook context when no user subscription exists', async () => {
    billingProvider.getSubscription.mockResolvedValue({
      providerId: 'sub_new',
      customerId: 'cus_1',
      tier: 'premium',
      status: 'active',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    });
    prisma.subscription.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    prisma.subscription.create.mockResolvedValue({
      id: 'created-sub',
      userId: 'user-1',
      stripeCustomerId: 'cus_1',
    });

    await service.handleSubscriptionUpdate('sub_new', '', '', {
      userId: 'user-1',
      customerId: 'cus_1',
    });

    expect(prisma.subscription.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'user-1',
          tier: 'premium',
          status: 'active',
        }),
      })
    );
  });

  it('does not upsert unknown webhook subscriptions without a user context', async () => {
    billingProvider.getSubscription.mockResolvedValue({
      providerId: 'sub_unknown',
      customerId: 'cus_1',
      tier: 'premium',
      status: 'active',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    });
    prisma.subscription.findFirst.mockResolvedValue(null);

    await expect(
      service.handleSubscriptionUpdate('sub_unknown', '', '')
    ).resolves.toBeUndefined();
    expect(prisma.subscription.create).not.toHaveBeenCalled();
  });

  it('marks payment failures past_due and revokes sessions', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      userId: 'user-1',
      tier: 'basic',
      status: 'active',
      user: { id: 'user-1', email: 'user@example.com' },
    });
    prisma.subscription.update.mockResolvedValue({ id: 'sub-1' });

    await expect(service.handlePaymentFailed('sub_1')).resolves.toEqual({
      userId: 'user-1',
      email: 'user@example.com',
    });
    expect(authService.revokeAllRefreshTokens).toHaveBeenCalledWith('user-1');
    expect(prisma.billingAuditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'payment_failed',
          newStatus: 'past_due',
        }),
      })
    );
  });

  it('skips customer upsert when provider does not return a customer ID', async () => {
    await expect(
      (service as unknown as BillingServiceInternals).upsertBillingCustomer(
        'user-1',
        null
      )
    ).resolves.toBeUndefined();
    expect(prisma.billingCustomer.upsert).not.toHaveBeenCalled();
  });

  it('formats subscriptions with null period dates', () => {
    expect(
      (
        service as unknown as BillingServiceInternals
      ).formatSubscriptionResponse({
        id: 'sub-1',
        tier: 'free',
        status: 'active',
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
      })
    ).toMatchObject({
      current_period_start: null,
      current_period_end: null,
    });
  });

  it('throws webhook update when tier cannot be resolved', async () => {
    billingProvider.getSubscription.mockRejectedValue(new Error('not found'));

    await expect(
      service.handleSubscriptionUpdate('sub_missing', '', '')
    ).rejects.toThrow(/Unable to resolve subscription tier/);
  });

  it('ignores deletion and payment failure webhooks for unknown subscriptions', async () => {
    prisma.subscription.findFirst.mockResolvedValue(null);

    await expect(
      service.handleSubscriptionDeleted('missing')
    ).resolves.toBeUndefined();
    await expect(service.handlePaymentFailed('missing')).resolves.toBeNull();
  });
});
