import { MiddlewareConsumer, RequestMethod } from '@nestjs/common';
import { BillingModule, createBillingProviderFromEnv } from './billing.module';
import { FakeBillingProvider } from './providers/fake-billing.provider';
import { StripeBillingProvider } from './providers/stripe-billing.provider';

jest.mock('./providers/stripe-billing.provider', () => ({
  StripeBillingProvider: jest
    .fn()
    .mockImplementation(() => ({ provider: 'stripe' })),
}));

describe('BillingModule', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  it('uses fake billing outside production by default', () => {
    delete process.env.BILLING_PROVIDER;
    process.env.NODE_ENV = 'test';

    expect(createBillingProviderFromEnv()).toBeInstanceOf(FakeBillingProvider);
  });

  it('uses Stripe billing when explicitly configured', () => {
    process.env.BILLING_PROVIDER = 'stripe';

    expect(createBillingProviderFromEnv()).toEqual({ provider: 'stripe' });
    expect(StripeBillingProvider).toHaveBeenCalledTimes(1);
  });

  it('refuses to boot fake billing in production', () => {
    delete process.env.BILLING_PROVIDER;
    process.env.NODE_ENV = 'production';

    expect(() => createBillingProviderFromEnv()).toThrow(
      /required in production/
    );
  });

  it('registers raw-body middleware for Stripe webhooks', () => {
    const apply = jest.fn().mockReturnValue({ forRoutes: jest.fn() });
    const consumer = { apply };
    const module = new BillingModule();

    module.configure(consumer as unknown as MiddlewareConsumer);

    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.results[0]?.value.forRoutes).toHaveBeenCalledWith({
      path: 'billing/webhooks/stripe',
      method: RequestMethod.POST,
    });
  });
});
