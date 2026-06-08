import { BadRequestException } from '@nestjs/common';
import { WebhookService } from './webhook.service';
import { BillingProvider } from '../interfaces/billing-provider.interface';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BillingService } from './billing.service';
import { NotificationQueue } from '../../../common/queues/notification.queue';

describe('WebhookService', () => {
  let provider: { constructWebhookEvent: jest.Mock };
  let prisma: {
    stripeEvent: {
      create: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
    };
  };
  let billingService: {
    handleSubscriptionUpdate: jest.Mock;
    handleSubscriptionDeleted: jest.Mock;
    handlePaymentFailed: jest.Mock;
  };
  let notificationQueue: { emailQueue: { add: jest.Mock } };
  let service: WebhookService;

  beforeEach(() => {
    provider = {
      constructWebhookEvent: jest.fn(),
    };
    prisma = {
      stripeEvent: {
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    billingService = {
      handleSubscriptionUpdate: jest.fn().mockResolvedValue(undefined),
      handleSubscriptionDeleted: jest.fn().mockResolvedValue(undefined),
      handlePaymentFailed: jest.fn(),
    };
    notificationQueue = {
      emailQueue: {
        add: jest.fn().mockResolvedValue(undefined),
      },
    };

    service = new WebhookService(
      provider as unknown as BillingProvider,
      prisma as unknown as PrismaService,
      billingService as unknown as BillingService,
      notificationQueue as unknown as NotificationQueue
    );
  });

  it('rejects invalid webhook signatures', async () => {
    provider.constructWebhookEvent.mockRejectedValue(
      new Error('bad signature')
    );

    await expect(
      service.handleWebhook(Buffer.from('{}'), 'sig')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('activates checkout by passing missing metadata through for provider resolution', async () => {
    provider.constructWebhookEvent.mockResolvedValue({
      id: 'evt_checkout',
      type: 'checkout.session.completed',
      data: {
        subscription: 'sub_1',
        customer: 'cus_1',
        client_reference_id: 'user-1',
        metadata: {},
      },
    });

    await service.handleWebhook(Buffer.from('{}'), 'sig');

    expect(billingService.handleSubscriptionUpdate).toHaveBeenCalledWith(
      'sub_1',
      '',
      'active',
      { userId: 'user-1', customerId: 'cus_1' }
    );
    expect(prisma.stripeEvent.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { stripeEventId: 'evt_checkout' },
        data: expect.objectContaining({ status: 'processed' }),
      })
    );
  });

  it('skips already processed duplicate events deterministically', async () => {
    provider.constructWebhookEvent.mockResolvedValue({
      id: 'evt_duplicate',
      type: 'customer.subscription.deleted',
      data: { id: 'sub_1' },
    });
    prisma.stripeEvent.create.mockRejectedValue({ code: 'P2002' });
    prisma.stripeEvent.findUnique.mockResolvedValue({
      stripeEventId: 'evt_duplicate',
      processedAt: new Date(),
      status: 'processed',
    });

    await service.handleWebhook(Buffer.from('{}'), 'sig');

    expect(billingService.handleSubscriptionDeleted).not.toHaveBeenCalled();
  });

  it('skips duplicate deliveries that are already processing', async () => {
    provider.constructWebhookEvent.mockResolvedValue({
      id: 'evt_processing',
      type: 'customer.subscription.deleted',
      data: { id: 'sub_1' },
    });
    prisma.stripeEvent.create.mockRejectedValue({ code: 'P2002' });
    prisma.stripeEvent.findUnique.mockResolvedValue({
      stripeEventId: 'evt_processing',
      processedAt: null,
      status: 'processing',
    });

    await service.handleWebhook(Buffer.from('{}'), 'sig');

    expect(billingService.handleSubscriptionDeleted).not.toHaveBeenCalled();
  });

  it('dispatches subscription update, delete, payment failure, and unknown events', async () => {
    provider.constructWebhookEvent
      .mockResolvedValueOnce({
        id: 'evt_update',
        type: 'customer.subscription.updated',
        data: {
          id: 'sub_1',
          customer: 'cus_1',
          status: 'trialing',
          metadata: { userId: 'user-1', tier: 'premium' },
        },
      })
      .mockResolvedValueOnce({
        id: 'evt_delete',
        type: 'customer.subscription.deleted',
        data: { subscription_id: 'sub_1' },
      })
      .mockResolvedValueOnce({
        id: 'evt_failed',
        type: 'invoice.payment_failed',
        data: { subscription: 'sub_1' },
      })
      .mockResolvedValueOnce({
        id: 'evt_unknown',
        type: 'customer.created',
        data: {},
      });
    billingService.handlePaymentFailed.mockResolvedValue({
      userId: 'user-1',
      email: 'user@example.com',
    });

    await service.handleWebhook(Buffer.from('{}'), 'sig');
    await service.handleWebhook(Buffer.from('{}'), 'sig');
    await service.handleWebhook(Buffer.from('{}'), 'sig');
    await service.handleWebhook(Buffer.from('{}'), 'sig');

    expect(billingService.handleSubscriptionUpdate).toHaveBeenCalledWith(
      'sub_1',
      'premium',
      'trialing',
      { userId: 'user-1', customerId: 'cus_1' }
    );
    expect(billingService.handleSubscriptionDeleted).toHaveBeenCalledWith(
      'sub_1'
    );
    expect(notificationQueue.emailQueue.add).toHaveBeenCalledWith(
      'send-payment-failed',
      expect.objectContaining({
        type: 'payment_failed',
        userId: 'user-1',
        email: 'user@example.com',
      }),
      expect.objectContaining({
        jobId: expect.stringContaining('payment-failed-user-1'),
      })
    );
  });

  it('records permanent processing failures without rethrowing', async () => {
    provider.constructWebhookEvent.mockResolvedValue({
      id: 'evt_permanent_failure',
      type: 'customer.subscription.updated',
      data: { id: 'sub_1' },
    });
    billingService.handleSubscriptionUpdate.mockRejectedValue(
      new Error('bad tier')
    );

    await expect(
      service.handleWebhook(Buffer.from('{}'), 'sig')
    ).resolves.toBeUndefined();

    expect(prisma.stripeEvent.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { stripeEventId: 'evt_permanent_failure' },
        data: { status: 'failed', processingError: 'bad tier' },
      })
    );
  });

  it('rethrows transient processing failures so Stripe can retry', async () => {
    provider.constructWebhookEvent.mockResolvedValue({
      id: 'evt_transient_failure',
      type: 'customer.subscription.deleted',
      data: { id: 'sub_1' },
    });
    billingService.handleSubscriptionDeleted.mockRejectedValue(
      new Error('P1001 database unavailable')
    );

    await expect(
      service.handleWebhook(Buffer.from('{}'), 'sig')
    ).rejects.toThrow(/P1001/);
  });

  it('ignores malformed events with missing IDs', async () => {
    provider.constructWebhookEvent
      .mockResolvedValueOnce({
        id: 'evt_missing_checkout',
        type: 'checkout.session.completed',
        data: { customer: 'cus_1' },
      })
      .mockResolvedValueOnce({
        id: 'evt_missing_update',
        type: 'customer.subscription.updated',
        data: {},
      })
      .mockResolvedValueOnce({
        id: 'evt_missing_delete',
        type: 'customer.subscription.deleted',
        data: {},
      })
      .mockResolvedValueOnce({
        id: 'evt_missing_invoice',
        type: 'invoice.payment_failed',
        data: {},
      });

    await service.handleWebhook(Buffer.from('{}'), 'sig');
    await service.handleWebhook(Buffer.from('{}'), 'sig');
    await service.handleWebhook(Buffer.from('{}'), 'sig');
    await service.handleWebhook(Buffer.from('{}'), 'sig');

    expect(billingService.handleSubscriptionUpdate).not.toHaveBeenCalled();
    expect(billingService.handleSubscriptionDeleted).not.toHaveBeenCalled();
    expect(billingService.handlePaymentFailed).not.toHaveBeenCalled();
  });

  it('replays stored failed events and rejects missing replay targets', async () => {
    prisma.stripeEvent.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        stripeEventId: 'evt_replay',
        type: 'customer.subscription.deleted',
        payload: { id: 'sub_1' },
        processedAt: null,
        status: 'failed',
      });
    prisma.stripeEvent.create.mockRejectedValueOnce({ code: 'P2002' });
    prisma.stripeEvent.findUnique.mockResolvedValueOnce({
      stripeEventId: 'evt_replay',
      processedAt: null,
      status: 'received',
    });

    await expect(
      service.replayEvent('missing', 'admin-1')
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.replayEvent('evt_replay', 'admin-1')
    ).resolves.toBeUndefined();
  });

  it('processes simulated webhooks through the normal pipeline', async () => {
    await service.handleSimulatedWebhook('customer.subscription.deleted', {
      id: 'sub_sim',
    });

    expect(billingService.handleSubscriptionDeleted).toHaveBeenCalledWith(
      'sub_sim'
    );
    expect(prisma.stripeEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          stripeEventId: expect.stringMatching(/^sim_evt_/),
        }),
      })
    );
  });
});
