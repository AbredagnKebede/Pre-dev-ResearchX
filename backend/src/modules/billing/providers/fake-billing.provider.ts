import { Injectable, Logger } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import {
  BillingProvider,
  SubscriptionResult,
  CancelResult,
  SubscriptionDetails,
  Invoice,
  WebhookEvent,
} from '../interfaces/billing-provider.interface';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class FakeBillingProvider implements BillingProvider {
  private readonly logger = new Logger(FakeBillingProvider.name);
  private readonly failRate: number;

  constructor() {
    this.failRate = parseInt(process.env.FAKE_BILLING_FAIL_RATE || '0', 10);
  }

  async createSubscription(
    userId: string,
    tier: string,
    options?: { trialDays?: number; customerId?: string }
  ): Promise<SubscriptionResult> {
    this.logger.log(`Creating subscription: user=${userId}, tier=${tier}`);
    this.simulateFailure('createSubscription');

    const now = new Date();
    const periodEnd = new Date(now.getTime() + THIRTY_DAYS_MS);

    if (options?.trialDays) {
      periodEnd.setTime(
        now.getTime() + options.trialDays * 24 * 60 * 60 * 1000
      );
    }

    return {
      providerId: `fake_sub_${uuidv4()}`,
      customerId: options?.customerId || `fake_cust_${uuidv4()}`,
      tier,
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
    };
  }

  async updateSubscription(
    subscriptionId: string,
    newTier: string
  ): Promise<SubscriptionResult> {
    this.logger.log(
      `Updating subscription: id=${subscriptionId}, newTier=${newTier}`
    );
    this.simulateFailure('updateSubscription');

    const now = new Date();
    return {
      providerId: subscriptionId,
      customerId: `fake_cust_${subscriptionId}`,
      tier: newTier,
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + THIRTY_DAYS_MS),
    };
  }

  async cancelSubscription(
    subscriptionId: string,
    cancelAtPeriodEnd = true
  ): Promise<CancelResult> {
    this.logger.log(
      `Cancelling subscription: id=${subscriptionId}, atPeriodEnd=${cancelAtPeriodEnd}`
    );
    this.simulateFailure('cancelSubscription');

    return {
      success: true,
      cancelAtPeriodEnd,
      cancelAt: cancelAtPeriodEnd
        ? new Date(Date.now() + THIRTY_DAYS_MS)
        : new Date(),
    };
  }

  async getSubscription(subscriptionId: string): Promise<SubscriptionDetails> {
    this.logger.log(`Getting subscription: id=${subscriptionId}`);
    this.simulateFailure('getSubscription');

    const now = new Date();
    return {
      providerId: subscriptionId,
      customerId: `fake_cust_${uuidv4()}`,
      tier: 'basic',
      status: 'active',
      currentPeriodStart: new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000),
      currentPeriodEnd: new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000),
      cancelAtPeriodEnd: false,
    };
  }

  async getInvoices(customerId: string, limit = 10): Promise<Invoice[]> {
    this.logger.log(`Getting invoices: customer=${customerId}, limit=${limit}`);
    this.simulateFailure('getInvoices');

    const now = Date.now();
    const count = Math.min(limit, 3);

    return Array.from({ length: count }, (_, i) => ({
      id: `fake_inv_${uuidv4()}`,
      amount: (i + 1) * 1999,
      currency: 'usd',
      status: i === 0 ? 'paid' : 'paid',
      createdAt: new Date(now - i * THIRTY_DAYS_MS),
      pdfUrl: `https://fake-billing.local/invoices/fake_inv_${i}.pdf`,
    }));
  }

  async constructWebhookEvent(
    rawBody: Buffer,
    signature: string
  ): Promise<WebhookEvent> {
    void signature;
    this.logger.log('Constructing webhook event (no signature verification)');

    const parsed = JSON.parse(rawBody.toString());
    return {
      id: parsed.id || `fake_evt_${uuidv4()}`,
      type: parsed.type,
      data: parsed.data || {},
    };
  }

  private simulateFailure(operation: string): void {
    if (this.failRate > 0 && Math.random() * 100 < this.failRate) {
      throw new Error(
        `[FakeBillingProvider] Simulated failure in ${operation} (fail rate: ${this.failRate}%)`
      );
    }
  }
}
