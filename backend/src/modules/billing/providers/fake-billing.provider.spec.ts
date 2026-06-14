import { FakeBillingProvider } from './fake-billing.provider';

describe('FakeBillingProvider', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('reuses a supplied customer ID when creating a subscription', async () => {
    const provider = new FakeBillingProvider();

    const result = await provider.createSubscription('user-1', 'basic', {
      customerId: 'fake_cust_existing',
    });

    expect(result).toMatchObject({
      customerId: 'fake_cust_existing',
      tier: 'basic',
      status: 'active',
    });
  });

  it('supports trial subscription periods and generated customers', async () => {
    const provider = new FakeBillingProvider();

    const result = await provider.createSubscription('user-1', 'premium', {
      trialDays: 7,
    });

    expect(result.customerId).toMatch(/^fake_cust_/);
    expect(
      result.currentPeriodEnd!.getTime() - result.currentPeriodStart!.getTime()
    ).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('updates, cancels, and retrieves fake subscriptions', async () => {
    const provider = new FakeBillingProvider();

    await expect(
      provider.updateSubscription('fake_sub_1', 'premium')
    ).resolves.toMatchObject({
      providerId: 'fake_sub_1',
      tier: 'premium',
      status: 'active',
    });
    await expect(
      provider.cancelSubscription('fake_sub_1', true)
    ).resolves.toMatchObject({
      success: true,
      cancelAtPeriodEnd: true,
    });
    await expect(
      provider.cancelSubscription('fake_sub_1', false)
    ).resolves.toMatchObject({
      success: true,
      cancelAtPeriodEnd: false,
    });
    await expect(provider.getSubscription('fake_sub_1')).resolves.toMatchObject(
      {
        providerId: 'fake_sub_1',
        tier: 'basic',
      }
    );
  });

  it('can simulate provider failures for dev testing', async () => {
    process.env.FAKE_BILLING_FAIL_RATE = '100';
    const provider = new FakeBillingProvider();

    await expect(provider.getInvoices('fake_cust_1')).rejects.toThrow(
      /Simulated failure/
    );
  });

  it('returns plausible invoices for local development', async () => {
    const provider = new FakeBillingProvider();

    const invoices = await provider.getInvoices('fake_cust_1', 2);

    expect(invoices).toHaveLength(2);
    expect(invoices[0]).toMatchObject({ currency: 'usd', status: 'paid' });
  });

  it('parses fake webhook events without signature verification', async () => {
    const provider = new FakeBillingProvider();

    const event = await provider.constructWebhookEvent(
      Buffer.from(
        JSON.stringify({
          id: 'evt_1',
          type: 'invoice.payment_failed',
          data: { id: 'in_1' },
        })
      ),
      ''
    );

    expect(event).toEqual({
      id: 'evt_1',
      type: 'invoice.payment_failed',
      data: { id: 'in_1' },
    });
  });

  it('generates event IDs and defaults data for minimal fake webhooks', async () => {
    const provider = new FakeBillingProvider();

    const event = await provider.constructWebhookEvent(
      Buffer.from(JSON.stringify({ type: 'customer.created' })),
      'ignored'
    );

    expect(event.id).toMatch(/^fake_evt_/);
    expect(event.data).toEqual({});
  });
});
