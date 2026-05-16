import api from './api';
import {
  BillingInvoice,
  BillingMutationResponse,
  BillingSubscribeResponse,
  BillingSubscription,
} from './types';

export type PaidTier = 'basic' | 'premium' | 'enterprise';

export const billingApi = {
  async getSubscription() {
    const response = await api.get<BillingSubscription>('/billing/subscription');
    return response.data;
  },

  async getInvoices(limit = 10) {
    const response = await api.get<{ data: BillingInvoice[]; total: number }>(
      '/billing/invoices',
      { params: { limit } },
    );
    return response.data;
  },

  async subscribe(tier: PaidTier) {
    const response = await api.post<BillingSubscribeResponse>('/billing/subscribe', {
      tier,
    });
    return response.data;
  },

  async update(tier: PaidTier) {
    const response = await api.put<BillingMutationResponse>('/billing/update', {
      tier,
    });
    return response.data;
  },

  async cancel() {
    const response = await api.post<BillingMutationResponse>('/billing/cancel');
    return response.data;
  },
};
