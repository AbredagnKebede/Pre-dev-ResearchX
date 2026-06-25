import { apiClient, unwrap } from './client';
import { extractArray, isRecord, toMessageResponse, toNumberValue, toStringValue } from './normalizers';
import type { SubscribeDto, UpdateSubscriptionDto } from '../schemas/billing';
import type { BillingPortalDto, InvoiceDto, MessageResponseDto, SubscriptionDto } from '../types';

export const getSubscription = (): Promise<SubscriptionDto | null> =>
  unwrap(apiClient.get<unknown>('/billing/subscription')).then((response) => {
    if (!isRecord(response) || Object.keys(response).length === 0) {
      return null;
    }

    return normalizeSubscription(response);
  });

export const getInvoices = (): Promise<InvoiceDto[]> =>
  unwrap(apiClient.get<unknown>('/billing/invoices', { params: { limit: 20 } })).then((response) =>
    extractArray<unknown>(response, ['data', 'items', 'invoices']).map(normalizeInvoice),
  );

export const subscribe = (payload: SubscribeDto): Promise<BillingPortalDto> =>
  unwrap(apiClient.post<unknown>('/billing/subscribe', payload)).then(normalizePortal);

export const updateSubscription = (payload: UpdateSubscriptionDto): Promise<BillingPortalDto> =>
  unwrap(apiClient.put<unknown>('/billing/update', payload)).then(normalizePortal);

export const cancelSubscription = (): Promise<MessageResponseDto> =>
  unwrap(apiClient.post<unknown>('/billing/cancel')).then((response) => toMessageResponse(response, 'Subscription cancelled.'));

const normalizeSubscription = (value: unknown): SubscriptionDto => {
  const item = isRecord(value) && isRecord(value.subscription) ? value.subscription : value;
  const subscription = isRecord(item) ? item : {};

  return {
    id: toStringValue(subscription.id ?? subscription.subscriptionId),
    tier: toStringValue(subscription.tier, 'basic') as SubscriptionDto['tier'],
    planId: toStringValue(subscription.planId, ''),
    planName: toStringValue(subscription.planName, ''),
    status: toStringValue(subscription.status, 'active') as SubscriptionDto['status'],
    currentPeriodEnd: toStringValue(subscription.currentPeriodEnd, ''),
    cancelAtPeriodEnd: typeof subscription.cancelAtPeriodEnd === 'boolean' ? subscription.cancelAtPeriodEnd : undefined,
  };
};

const normalizeInvoice = (value: unknown): InvoiceDto => {
  const invoice = isRecord(value) ? value : {};

  return {
    id: toStringValue(invoice.id ?? invoice.invoiceId),
    number: toStringValue(invoice.number, ''),
    amount: toNumberValue(invoice.amount ?? invoice.amountPaid ?? invoice.total),
    currency: toStringValue(invoice.currency, 'usd'),
    status: toStringValue(invoice.status, 'open'),
    pdfUrl: toStringValue(invoice.pdfUrl ?? invoice.invoicePdf, ''),
    createdAt: toStringValue(invoice.createdAt, ''),
  };
};

const normalizePortal = (value: unknown): BillingPortalDto => {
  const item = isRecord(value) ? value : {};

  return {
    url: toStringValue(item.url ?? item.portalUrl ?? item.checkoutUrl, ''),
  };
};
