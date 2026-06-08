import {
  Injectable,
  Inject,
  Logger,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { NotificationQueue } from '../../../common/queues/notification.queue';
import {
  BillingProvider,
  BILLING_PROVIDER,
} from '../interfaces/billing-provider.interface';
import { BillingService } from './billing.service';
import { v4 as uuidv4 } from 'uuid';

type WebhookPayload = Record<string, unknown>;

@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    @Inject(BILLING_PROVIDER)
    private readonly billingProvider: BillingProvider,
    private readonly prisma: PrismaService,
    private readonly billingService: BillingService,
    private readonly notificationQueue: NotificationQueue
  ) {}

  /**
   * Primary entry point for real webhook payloads (Stripe or Fake).
   * Verifies signature via provider, checks idempotency, then dispatches.
   */
  async handleWebhook(rawBody: Buffer, signature: string): Promise<void> {
    let event;
    try {
      event = await this.billingProvider.constructWebhookEvent(
        rawBody,
        signature
      );
    } catch (err) {
      this.logger.error('Webhook signature verification failed', err);
      throw new BadRequestException('Invalid webhook signature');
    }

    await this.processEvent(event.id, event.type, event.data);
  }

  /**
   * Entry point for the dev-only simulation endpoint.
   * Generates a unique event ID and processes through the same pipeline.
   */
  async handleSimulatedWebhook(
    type: string,
    data: WebhookPayload
  ): Promise<void> {
    const eventId = `sim_evt_${uuidv4()}`;
    await this.processEvent(eventId, type, data);
  }

  async replayEvent(stripeEventId: string, replayedBy: string): Promise<void> {
    const event = await this.prisma.stripeEvent.findUnique({
      where: { stripeEventId },
    });

    if (!event) {
      throw new BadRequestException(`Stripe event ${stripeEventId} not found`);
    }

    await this.prisma.stripeEvent.update({
      where: { stripeEventId },
      data: {
        status: 'received',
        processingError: null,
        replayedAt: new Date(),
        replayedBy,
      },
    });

    await this.processEvent(
      event.stripeEventId,
      event.type,
      event.payload as WebhookPayload
    );
  }

  /**
   * Core event processing with idempotency guarantee.
   *
   * Flow:
   *  1. Idempotency check against stripe_events table
   *  2. Record event
   *  3. Dispatch to handler
   *  4. Mark processed (or record error)
   */
  private async processEvent(
    eventId: string,
    type: string,
    data: WebhookPayload
  ): Promise<void> {
    const existingEvent = await this.claimEvent(eventId, type, data);

    if (existingEvent?.processedAt) {
      this.logger.log(`Event ${eventId} already processed, skipping`);
      return;
    }
    if (existingEvent?.status === 'processing') {
      this.logger.log(
        `Event ${eventId} is already being processed, skipping duplicate delivery`
      );
      return;
    }

    try {
      if (existingEvent) {
        await this.prisma.stripeEvent.update({
          where: { stripeEventId: eventId },
          data: {
            status: 'processing',
            processingAttempts: { increment: 1 },
            lastAttemptAt: new Date(),
          },
        });
      }

      await this.dispatch(type, data);

      await this.prisma.stripeEvent.update({
        where: { stripeEventId: eventId },
        data: {
          status: 'processed',
          processedAt: new Date(),
          processingError: null,
        },
      });

      this.logger.log(`Event ${eventId} (${type}) processed successfully`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';

      await this.prisma.stripeEvent.update({
        where: { stripeEventId: eventId },
        data: { status: 'failed', processingError: message },
      });

      this.logger.error(
        `Event ${eventId} (${type}) processing failed: ${message}`
      );

      if (this.isTransientError(error)) {
        throw error;
      }
    }
  }

  private async claimEvent(
    eventId: string,
    type: string,
    data: WebhookPayload
  ) {
    try {
      await this.prisma.stripeEvent.create({
        data: {
          stripeEventId: eventId,
          type,
          payload: data as Prisma.InputJsonValue,
          status: 'processing',
          processingAttempts: 1,
          lastAttemptAt: new Date(),
        },
      });
      return null;
    } catch (error) {
      if (
        (error instanceof PrismaClientKnownRequestError &&
          error.code === 'P2002') ||
        (typeof error === 'object' &&
          error !== null &&
          (error as { code?: unknown }).code === 'P2002')
      ) {
        return this.prisma.stripeEvent.findUnique({
          where: { stripeEventId: eventId },
        });
      }
      throw error;
    }
  }

  private async dispatch(type: string, data: WebhookPayload): Promise<void> {
    switch (type) {
      case 'checkout.session.completed':
        await this.handleCheckoutCompleted(data);
        break;

      case 'customer.subscription.updated':
        await this.handleSubscriptionUpdated(data);
        break;

      case 'customer.subscription.deleted':
        await this.handleSubscriptionDeleted(data);
        break;

      case 'invoice.payment_failed':
        await this.handleInvoicePaymentFailed(data);
        break;

      default:
        this.logger.log(`Unhandled event type: ${type}`);
    }
  }

  private async handleCheckoutCompleted(data: WebhookPayload): Promise<void> {
    const subscriptionId = this.getString(data.subscription);
    const customerId = this.getString(data.customer);
    const tier = this.getString(this.getObject(data.metadata)?.tier);
    const userId =
      this.getString(this.getObject(data.metadata)?.userId) ||
      this.getString(data.client_reference_id);

    if (!subscriptionId || !customerId) {
      this.logger.warn(
        'checkout.session.completed: missing subscription or customer ID'
      );
      return;
    }

    // The subscription record should already exist from the subscribe() call.
    // This webhook is the source of truth for activating Stripe subscriptions.
    await this.billingService.handleSubscriptionUpdate(
      subscriptionId,
      tier || '',
      'active',
      { userId, customerId }
    );
  }

  private async handleSubscriptionUpdated(data: WebhookPayload): Promise<void> {
    const subscriptionId =
      this.getString(data.id) || this.getString(data.subscription_id);
    const customerId = this.getString(data.customer);
    const tier =
      this.getString(this.getObject(data.metadata)?.tier) ||
      this.getString(data.tier);
    const status = this.getString(data.status) || 'active';
    const userId = this.getString(this.getObject(data.metadata)?.userId);

    if (!subscriptionId) {
      this.logger.warn(
        'customer.subscription.updated: missing subscription ID'
      );
      return;
    }

    await this.billingService.handleSubscriptionUpdate(
      subscriptionId,
      tier || 'basic',
      status,
      { userId, customerId }
    );
  }

  private async handleSubscriptionDeleted(data: WebhookPayload): Promise<void> {
    const subscriptionId =
      this.getString(data.id) || this.getString(data.subscription_id);

    if (!subscriptionId) {
      this.logger.warn(
        'customer.subscription.deleted: missing subscription ID'
      );
      return;
    }

    await this.billingService.handleSubscriptionDeleted(subscriptionId);
  }

  private async handleInvoicePaymentFailed(
    data: WebhookPayload
  ): Promise<void> {
    const subscriptionId =
      this.getString(data.subscription) || this.getString(data.subscription_id);

    if (!subscriptionId) {
      this.logger.warn('invoice.payment_failed: missing subscription ID');
      return;
    }

    const userInfo =
      await this.billingService.handlePaymentFailed(subscriptionId);

    if (userInfo) {
      await this.notificationQueue.emailQueue.add(
        'send-payment-failed',
        {
          job_id: uuidv4(),
          type: 'payment_failed',
          userId: userInfo.userId,
          email: userInfo.email,
        },
        {
          jobId: `payment-failed-${userInfo.userId}-${Date.now()}`,
        }
      );
    }
  }

  /**
   * Determines if an error is transient (worth retrying) vs permanent.
   * Database connection errors or timeouts → transient.
   * Business logic errors → permanent.
   */
  private isTransientError(error: unknown): boolean {
    if (error instanceof Error) {
      const transientPatterns = [
        'ECONNREFUSED',
        'ETIMEDOUT',
        'ENOTFOUND',
        'P1001', // Prisma: can't reach database
        'P1002', // Prisma: database timeout
      ];
      return transientPatterns.some(p => error.message.includes(p));
    }
    return false;
  }

  private getString(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
  }

  private getObject(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : undefined;
  }
}
