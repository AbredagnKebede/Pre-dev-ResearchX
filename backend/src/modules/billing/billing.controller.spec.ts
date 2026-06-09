import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Request } from 'express';
import { User } from '@prisma/client';
import { BillingController } from './billing.controller';
import { BillingService } from './services/billing.service';
import { WebhookService } from './services/webhook.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from '../admin/guards/admin.guard';

describe('BillingController', () => {
  const user = { id: 'user-1' } as User;
  let billingService: {
    subscribe: jest.Mock;
    updateSubscription: jest.Mock;
    cancelSubscription: jest.Mock;
    getSubscription: jest.Mock;
    getInvoices: jest.Mock;
  };
  let webhookService: {
    handleWebhook: jest.Mock;
    handleSimulatedWebhook: jest.Mock;
    replayEvent: jest.Mock;
  };
  let controller: BillingController;

  beforeEach(() => {
    billingService = {
      subscribe: jest.fn(),
      updateSubscription: jest.fn(),
      cancelSubscription: jest.fn(),
      getSubscription: jest.fn(),
      getInvoices: jest.fn(),
    };
    webhookService = {
      handleWebhook: jest.fn().mockResolvedValue(undefined),
      handleSimulatedWebhook: jest.fn().mockResolvedValue(undefined),
      replayEvent: jest.fn().mockResolvedValue(undefined),
    };
    controller = new BillingController(
      billingService as unknown as BillingService,
      webhookService as unknown as WebhookService
    );
  });

  it('delegates authenticated subscription actions to the billing service', async () => {
    billingService.subscribe.mockResolvedValue({ tier: 'basic' });
    billingService.updateSubscription.mockResolvedValue({ tier: 'premium' });
    billingService.cancelSubscription.mockResolvedValue({ success: true });

    await expect(
      controller.subscribe(user, { tier: 'basic' })
    ).resolves.toEqual({
      tier: 'basic',
    });
    await expect(
      controller.updateSubscription(user, { tier: 'premium' })
    ).resolves.toEqual({
      tier: 'premium',
    });
    await expect(controller.cancelSubscription(user)).resolves.toEqual({
      success: true,
    });
  });

  it('returns invoice data with total count', async () => {
    billingService.getInvoices.mockResolvedValue([{ id: 'inv_1' }]);

    await expect(controller.getInvoices(user, 10)).resolves.toEqual({
      data: [{ id: 'inv_1' }],
      total: 1,
    });
  });

  it('returns the current subscription details', async () => {
    billingService.getSubscription.mockResolvedValue({ tier: 'free' });

    await expect(controller.getSubscription(user)).resolves.toEqual({
      tier: 'free',
    });
    expect(billingService.getSubscription).toHaveBeenCalledWith('user-1');
  });

  it('rejects Stripe webhooks when raw body is missing', async () => {
    await expect(
      controller.stripeWebhook({} as Request, 'sig')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('processes Stripe webhooks with raw body and signature', async () => {
    await expect(
      controller.stripeWebhook(
        { rawBody: Buffer.from('{}') } as Request & { rawBody: Buffer },
        'sig'
      )
    ).resolves.toEqual({ received: true });

    expect(webhookService.handleWebhook).toHaveBeenCalledWith(
      Buffer.from('{}'),
      'sig'
    );
  });

  it('passes an empty signature when Stripe header is absent', async () => {
    const rawBody = Buffer.from('{}');

    await controller.stripeWebhook(
      { rawBody } as Request & { rawBody: Buffer },
      undefined as unknown as string
    );

    expect(webhookService.handleWebhook).toHaveBeenCalledWith(rawBody, '');
  });

  it('blocks simulated webhooks in production or Stripe mode', async () => {
    const previousEnv = { ...process.env };
    process.env.NODE_ENV = 'production';

    await expect(
      controller.simulateWebhook({ type: 'invoice.payment_failed', data: {} })
    ).rejects.toBeInstanceOf(ForbiddenException);

    process.env = previousEnv;
  });

  it('blocks simulated webhooks when Stripe provider is active outside production', async () => {
    const previousEnv = { ...process.env };
    process.env.NODE_ENV = 'test';
    process.env.BILLING_PROVIDER = 'stripe';

    await expect(
      controller.simulateWebhook({ type: 'invoice.payment_failed', data: {} })
    ).rejects.toBeInstanceOf(ForbiddenException);

    process.env = previousEnv;
  });

  it('processes simulated webhooks in non-production fake mode', async () => {
    const previousEnv = { ...process.env };
    process.env.NODE_ENV = 'test';
    process.env.BILLING_PROVIDER = 'fake';

    await expect(
      controller.simulateWebhook({
        type: 'invoice.payment_failed',
        data: { id: 'in_1' },
      })
    ).resolves.toEqual({ received: true, simulated: true });

    expect(webhookService.handleSimulatedWebhook).toHaveBeenCalledWith(
      'invoice.payment_failed',
      { id: 'in_1' }
    );

    process.env = previousEnv;
  });

  it('replays stored Stripe events through the webhook service', async () => {
    await expect(
      controller.replayStripeWebhook(user, 'evt_1')
    ).resolves.toEqual({ replayed: true });

    expect(webhookService.replayEvent).toHaveBeenCalledWith('evt_1', 'user-1');
  });

  it('should_gate_webhook_replay_with_jwt_then_admin_guard_not_a_subscription_tier', () => {
    const guards: unknown[] = Reflect.getMetadata(
      GUARDS_METADATA,
      BillingController.prototype.replayStripeWebhook
    );
    expect(guards).toEqual([JwtAuthGuard, AdminGuard]);
  });
});
