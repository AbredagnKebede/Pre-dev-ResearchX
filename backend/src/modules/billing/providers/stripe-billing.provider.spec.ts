const stripeMock = {
  customers: {
    create: jest.fn(),
  },
  checkout: {
    sessions: {
      create: jest.fn(),
    },
  },
  subscriptions: {
    retrieve: jest.fn(),
    update: jest.fn(),
    cancel: jest.fn(),
  },
  invoices: {
    list: jest.fn(),
  },
  webhooks: {
    constructEvent: jest.fn(),
  },
};

jest.mock('stripe', () => jest.fn(() => stripeMock));

import { StripeBillingProvider } from './stripe-billing.provider';

describe('StripeBillingProvider', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      STRIPE_SECRET_KEY: 'sk_test',
      STRIPE_WEBHOOK_SECRET: 'whsec_test',
      STRIPE_PRICE_BASIC: 'price_basic',
      STRIPE_PRICE_PREMIUM: 'price_premium',
      STRIPE_PRICE_ENTERPRISE: 'price_enterprise',
      FRONTEND_URL: 'https://app.example.com/',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('fails fast when webhook secret is missing in Stripe mode', () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;

    expect(() => new StripeBillingProvider()).toThrow(/STRIPE_WEBHOOK_SECRET/);
  });

  it('fails fast when required Stripe config is missing', () => {
    delete process.env.STRIPE_SECRET_KEY;
    expect(() => new StripeBillingProvider()).toThrow(/STRIPE_SECRET_KEY/);

    process.env.STRIPE_SECRET_KEY = 'sk_test';
    delete process.env.STRIPE_PRICE_BASIC;
    expect(() => new StripeBillingProvider()).toThrow(/STRIPE_PRICE_BASIC/);

    process.env.STRIPE_PRICE_BASIC = 'price_basic';
    delete process.env.FRONTEND_URL;
    expect(() => new StripeBillingProvider()).toThrow(/FRONTEND_URL/);
  });

  it('creates checkout sessions with a reusable customer ID', async () => {
    stripeMock.checkout.sessions.create.mockResolvedValue({
      id: 'cs_1',
      url: 'https://checkout.stripe.test/session',
    });

    const provider = new StripeBillingProvider();
    const result = await provider.createSubscription('user-1', 'basic', {
      customerId: 'cus_existing',
    });

    expect(stripeMock.customers.create).not.toHaveBeenCalled();
    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: 'cus_existing',
        success_url:
          'https://app.example.com/billing/success?session_id={CHECKOUT_SESSION_ID}',
        cancel_url: 'https://app.example.com/billing/cancel',
      })
    );
    expect(result).toMatchObject({
      customerId: 'cus_existing',
      requiresConfirmation: true,
    });
  });

  it('creates a Stripe customer when no reusable customer exists', async () => {
    stripeMock.customers.create.mockResolvedValue({ id: 'cus_new' });
    stripeMock.checkout.sessions.create.mockResolvedValue({
      id: 'cs_2',
      url: null,
    });

    const provider = new StripeBillingProvider();
    const result = await provider.createSubscription('user-2', 'premium', {
      trialDays: 14,
    });

    expect(stripeMock.customers.create).toHaveBeenCalledWith({
      metadata: { userId: 'user-2' },
    });
    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: 'cus_new',
        subscription_data: expect.objectContaining({
          trial_period_days: 14,
        }),
      })
    );
    expect(result).toMatchObject({
      customerId: 'cus_new',
      checkoutUrl: undefined,
      checkoutSessionId: 'cs_2',
    });
  });

  it('preserves metadata when updating subscription tier', async () => {
    stripeMock.subscriptions.retrieve.mockResolvedValue({
      id: 'sub_1',
      customer: 'cus_1',
      metadata: { userId: 'user-1', tier: 'basic' },
      items: {
        data: [{ id: 'si_1', price: { id: 'price_basic' } }],
      },
      created: 1_700_000_000,
      status: 'active',
      cancel_at_period_end: false,
    });
    stripeMock.subscriptions.update.mockResolvedValue({
      id: 'sub_1',
      customer: 'cus_1',
      metadata: { userId: 'user-1', tier: 'premium' },
      items: {
        data: [
          {
            id: 'si_1',
            price: { id: 'price_premium' },
            current_period_start: 1_700_000_000,
            current_period_end: 1_702_592_000,
          },
        ],
      },
      created: 1_700_000_000,
      status: 'active',
      cancel_at_period_end: false,
    });

    const provider = new StripeBillingProvider();
    await provider.updateSubscription('sub_1', 'premium');

    expect(stripeMock.subscriptions.update).toHaveBeenCalledWith(
      'sub_1',
      expect.objectContaining({
        metadata: { userId: 'user-1', tier: 'premium' },
      })
    );
  });

  it('throws when updating a subscription without items', async () => {
    stripeMock.subscriptions.retrieve.mockResolvedValue({
      id: 'sub_empty',
      customer: 'cus_1',
      metadata: {},
      items: { data: [] },
      created: 1_700_000_000,
      status: 'active',
      cancel_at_period_end: false,
    });

    const provider = new StripeBillingProvider();

    await expect(
      provider.updateSubscription('sub_empty', 'premium')
    ).rejects.toThrow(/No subscription item/);
  });

  it('cancels subscriptions at period end or immediately', async () => {
    stripeMock.subscriptions.update.mockResolvedValue({
      id: 'sub_1',
      customer: 'cus_1',
      metadata: {},
      items: {
        data: [
          { price: { id: 'price_basic' }, current_period_end: 1_702_592_000 },
        ],
      },
      created: 1_700_000_000,
      status: 'active',
      cancel_at_period_end: true,
    });
    stripeMock.subscriptions.cancel.mockResolvedValue({});

    const provider = new StripeBillingProvider();

    await expect(
      provider.cancelSubscription('sub_1', true)
    ).resolves.toMatchObject({
      success: true,
      cancelAtPeriodEnd: true,
    });
    await expect(
      provider.cancelSubscription('sub_1', false)
    ).resolves.toMatchObject({
      success: true,
      cancelAtPeriodEnd: false,
    });
    expect(stripeMock.subscriptions.cancel).toHaveBeenCalledWith('sub_1');
  });

  it('retrieves subscription details using metadata or price mapping for tier', async () => {
    stripeMock.subscriptions.retrieve.mockResolvedValueOnce({
      id: 'sub_1',
      customer: 'cus_1',
      metadata: { tier: 'enterprise' },
      items: {
        data: [{ price: { id: 'price_enterprise' } }],
      },
      created: 1_700_000_000,
      status: 'active',
      cancel_at_period_end: false,
    });
    stripeMock.subscriptions.retrieve.mockResolvedValueOnce({
      id: 'sub_2',
      customer: 'cus_2',
      metadata: {},
      items: {
        data: [
          {
            price: { id: 'price_premium' },
            current_period_start: 1_700_000_000,
            current_period_end: 1_702_592_000,
          },
        ],
      },
      created: 1_700_000_000,
      status: 'trialing',
      cancel_at_period_end: true,
    });

    const provider = new StripeBillingProvider();

    await expect(provider.getSubscription('sub_1')).resolves.toMatchObject({
      tier: 'enterprise',
    });
    await expect(provider.getSubscription('sub_2')).resolves.toMatchObject({
      tier: 'premium',
      status: 'trialing',
      cancelAtPeriodEnd: true,
    });
  });

  it('throws when subscription tier cannot be resolved from metadata or price', async () => {
    stripeMock.subscriptions.retrieve.mockResolvedValue({
      id: 'sub_unknown',
      customer: 'cus_1',
      metadata: {},
      items: { data: [{ price: { id: 'price_unknown' } }] },
      created: 1_700_000_000,
      status: 'active',
      cancel_at_period_end: false,
    });

    const provider = new StripeBillingProvider();

    await expect(provider.getSubscription('sub_unknown')).rejects.toThrow(
      /Unable to resolve tier/
    );
  });

  it('lists invoices and verifies webhook signatures', async () => {
    stripeMock.invoices.list.mockResolvedValue({
      data: [
        {
          id: 'inv_1',
          amount_due: 2500,
          currency: 'usd',
          status: null,
          created: 1_700_000_000,
          invoice_pdf: null,
        },
      ],
    });
    stripeMock.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1',
      type: 'invoice.payment_failed',
      data: { object: { subscription: 'sub_1' } },
    });

    const provider = new StripeBillingProvider();

    await expect(provider.getInvoices('cus_1', 1)).resolves.toMatchObject([
      { id: 'inv_1', amount: 2500, status: 'unknown' },
    ]);
    await expect(
      provider.constructWebhookEvent(Buffer.from('{}'), 'sig')
    ).resolves.toEqual({
      id: 'evt_1',
      type: 'invoice.payment_failed',
      data: { subscription: 'sub_1' },
    });
  });
});
