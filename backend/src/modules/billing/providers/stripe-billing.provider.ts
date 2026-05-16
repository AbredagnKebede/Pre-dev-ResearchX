import { Injectable } from '@nestjs/common';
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
  id: string;
  customer: string | unknown;
  metadata: Record<string, string>;
  status: string;
  cancel_at_period_end: boolean;
  items: {
    data: Array<{
      id?: string;
      price: {
        id: string;
      };
      current_period_start?: number;
      current_period_end?: number;
    }>;
  };
  created: number;
};

@Injectable()
export class StripeBillingProvider implements BillingProvider {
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
      throw new Error(
        'STRIPE_WEBHOOK_SECRET is required when BILLING_PROVIDER=stripe. Set it in your .env file.'
      );
    }

    for (const tier of Object.keys(TIER_PRICE_MAP)) {
      this.getPriceId(tier);
    }
    this.getFrontendUrl();

    this.stripe = new Stripe(secretKey);
  }

  async createSubscription(
    userId: string,
    tier: string,
    options?: { trialDays?: number; customerId?: string }
  ): Promise<SubscriptionResult> {
    const priceId = this.getPriceId(tier);
    const frontendUrl = this.getFrontendUrl();

    const customerId =
      options?.customerId || (await this.createCustomerForUser(userId));

    const checkoutSession = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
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
      customerId,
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
      metadata: { ...subscription.metadata, tier: newTier },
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
      tier: this.resolveTier(subscription),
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

  private async createCustomerForUser(userId: string): Promise<string> {
    const customer = await this.stripe.customers.create({
      metadata: { userId },
    });
    return customer.id;
  }

  private resolveTier(subscription: StripeSubscriptionWithPeriods): string {
    const metadataTier = subscription.metadata.tier;
    if (metadataTier) return metadataTier;

    const priceId = subscription.items.data[0]?.price.id;
    const tier = Object.entries(TIER_PRICE_MAP).find(
      ([, envKey]) => process.env[envKey] === priceId
    )?.[0];

    if (!tier) {
      throw new Error(
        `Unable to resolve tier for Stripe subscription ${subscription.id}`
      );
    }
    return tier;
  }

  private getFrontendUrl(): string {
    const frontendUrl = process.env.FRONTEND_URL;
    if (!frontendUrl) {
      throw new Error(
        'FRONTEND_URL is required when BILLING_PROVIDER=stripe so checkout redirects are production-safe.'
      );
    }
    return frontendUrl.replace(/\/$/, '');
  }
}
