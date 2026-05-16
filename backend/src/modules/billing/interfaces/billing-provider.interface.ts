export interface SubscriptionResult {
  providerId: string;
  customerId: string;
  tier: string;
  status: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  requiresConfirmation?: boolean;
  checkoutUrl?: string;
  checkoutSessionId?: string;
}

export interface CancelResult {
  success: boolean;
  cancelAtPeriodEnd: boolean;
  cancelAt?: Date;
}

export interface SubscriptionDetails {
  providerId: string;
  customerId: string;
  tier: string;
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
}

export interface Invoice {
  id: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: Date;
  pdfUrl?: string;
}

export interface WebhookEvent {
  id: string;
  type: string;
  data: Record<string, unknown>;
}

export interface BillingProvider {
  createSubscription(
    userId: string,
    tier: string,
    options?: { trialDays?: number; customerId?: string }
  ): Promise<SubscriptionResult>;

  updateSubscription(
    subscriptionId: string,
    newTier: string
  ): Promise<SubscriptionResult>;

  cancelSubscription(
    subscriptionId: string,
    cancelAtPeriodEnd?: boolean
  ): Promise<CancelResult>;

  getSubscription(subscriptionId: string): Promise<SubscriptionDetails>;

  getInvoices(customerId: string, limit?: number): Promise<Invoice[]>;

  constructWebhookEvent(
    rawBody: Buffer,
    signature: string
  ): Promise<WebhookEvent>;
}

export const BILLING_PROVIDER = Symbol('BILLING_PROVIDER');
