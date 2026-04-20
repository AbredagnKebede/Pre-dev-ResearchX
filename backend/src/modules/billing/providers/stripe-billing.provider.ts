import { Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';
import {
  BillingProvider,
  SubscriptionResult,
  CancelResult,
  SubscriptionDetails,
  Invoice,
  WebhookEvent,
} from '../interfaces/billing-provider.interface';

// Maps internal tier names to Stripe price IDs via environment
const TIER_PRICE_MAP: Record<string, string> = {
  basic: 'STRIPE_PRICE_BASIC',
  premium: 'STRIPE_PRICE_PREMIUM',
  enterprise: 'STRIPE_PRICE_ENTERPRISE',
};

type StripeClient = InstanceType<typeof Stripe>;
type StripeSubscriptionWithPeriods = {
  items: {
    data: Array<{
      current_period_start?: number;
      current_period_end?: number;
    }>;
  };
  created: number;
};

@Injectable()
export class StripeBillingProvider implements BillingProvider {
  private readonly logger = new Logger(StripeBillingProvider.name);
  private readonly stripe: StripeClient;
  private readonly webhookSecret: string;

  constructor() {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      throw new Error(
        'STRIPE_SECRET_KEY is required when BILLING_PROVIDER=stripe. Set it in your .env file.'
      );
    }

    this.webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
    if (!this.webhookSecret) {
      this.logger.warn(
        'STRIPE_WEBHOOK_SECRET is not set. Webhook signature verification will fail.'
      );
    }

    this.stripe = new Stripe(secretKey);
  }

  async createSubscription(
    userId: string,
    tier: string,
    options?: { trialDays?: number }
  ): Promise<SubscriptionResult> {
    const priceId = this.getPriceId(tier);
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

    const customer = await this.stripe.customers.create({
      metadata: { userId },
    });

    const checkoutSession = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customer.id,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${frontendUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${frontendUrl}/billing/cancel`,
      client_reference_id: userId,
      metadata: { userId, tier },
      subscription_data: {
        metadata: { userId, tier },
        ...(options?.trialDays && { trial_period_days: options.trialDays }),
      },
    });

    return {
      providerId: checkoutSession.id,
      customerId: customer.id,
      tier,
      status: 'checkout_pending',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      requiresConfirmation: true,
      checkoutUrl: checkoutSession.url || undefined,
      checkoutSessionId: checkoutSession.id,
    };
  }

  async updateSubscription(
    subscriptionId: string,
    newTier: string
  ): Promise<SubscriptionResult> {
    const priceId = this.getPriceId(newTier);

    const subscription =
      await this.stripe.subscriptions.retrieve(subscriptionId);
    const itemId = subscription.items.data[0]?.id;

    if (!itemId) {
      throw new Error(
        `No subscription item found for subscription ${subscriptionId}`
      );
    }

    const updated = await this.stripe.subscriptions.update(subscriptionId, {
      items: [{ id: itemId, price: priceId }],
      metadata: { tier: newTier },
      proration_behavior: 'create_prorations',
    });

    const { periodStart, periodEnd } = this.extractPeriodDates(updated);

    return {
      providerId: updated.id,
      customerId: updated.customer as string,
      tier: newTier,
      status: updated.status,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    };
  }

  async cancelSubscription(
    subscriptionId: string,
    cancelAtPeriodEnd = true
  ): Promise<CancelResult> {
    if (cancelAtPeriodEnd) {
      const updated = await this.stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: true,
      });

      const { periodEnd } = this.extractPeriodDates(updated);

      return {
        success: true,
        cancelAtPeriodEnd: true,
        cancelAt: periodEnd,
      };
    }

    await this.stripe.subscriptions.cancel(subscriptionId);
    return {
      success: true,
      cancelAtPeriodEnd: false,
      cancelAt: new Date(),
    };
  }

  async getSubscription(subscriptionId: string): Promise<SubscriptionDetails> {
    const subscription =
      await this.stripe.subscriptions.retrieve(subscriptionId);

    const { periodStart, periodEnd } = this.extractPeriodDates(subscription);

    return {
      providerId: subscription.id,
      customerId: subscription.customer as string,
      tier: (subscription.metadata.tier as string) || 'basic',
      status: subscription.status,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: subscription.cancel_at_period_end,
    };
  }

  async getInvoices(customerId: string, limit = 10): Promise<Invoice[]> {
    const invoices = await this.stripe.invoices.list({
      customer: customerId,
      limit,
    });

    return invoices.data.map(inv => ({
      id: inv.id,
      amount: inv.amount_due,
      currency: inv.currency,
      status: inv.status || 'unknown',
      createdAt: new Date(inv.created * 1000),
      pdfUrl: inv.invoice_pdf || undefined,
    }));
  }

  async constructWebhookEvent(
    rawBody: Buffer,
    signature: string
  ): Promise<WebhookEvent> {
    const event = this.stripe.webhooks.constructEvent(
      rawBody,
      signature,
      this.webhookSecret
    );

    return {
      id: event.id,
      type: event.type,
      data: event.data.object as unknown as Record<string, unknown>,
    };
  }

  /**
   * Stripe v22 (dahlia API) moved current_period_start/end
   * from the Subscription object to SubscriptionItem.
   */
  private extractPeriodDates(subscription: StripeSubscriptionWithPeriods) {
    const firstItem = subscription.items.data[0];
    const periodStart = firstItem?.current_period_start
      ? new Date(firstItem.current_period_start * 1000)
      : new Date(subscription.created * 1000);
    const periodEnd = firstItem?.current_period_end
      ? new Date(firstItem.current_period_end * 1000)
      : new Date(subscription.created * 1000 + 30 * 24 * 60 * 60 * 1000);

    return { periodStart, periodEnd };
  }

  private getPriceId(tier: string): string {
    const envKey = TIER_PRICE_MAP[tier];
    if (!envKey) {
      throw new Error(`No Stripe price mapping for tier: ${tier}`);
    }

    const priceId = process.env[envKey];
    if (!priceId) {
      throw new Error(
        `Environment variable ${envKey} is required for tier "${tier}". Set it in your .env file.`
      );
    }

    return priceId;
  }
}
