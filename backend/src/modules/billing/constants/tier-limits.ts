export interface TierLimits {
  researches_per_month: number;
  chat_messages_per_project: number;
  retention_days: number;
  collaboration: boolean;
  monitoring: boolean;
}

// -1 means unlimited
export const TIER_LIMITS: Record<string, TierLimits> = {
  free: {
    researches_per_month: 1,
    chat_messages_per_project: 50,
    retention_days: 7,
    collaboration: false,
    monitoring: false,
  },
  basic: {
    researches_per_month: 5,
    chat_messages_per_project: 500,
    retention_days: 180,
    collaboration: false,
    monitoring: false,
  },
  premium: {
    researches_per_month: -1,
    chat_messages_per_project: 5000,
    retention_days: 730,
    collaboration: true,
    monitoring: true,
  },
  enterprise: {
    researches_per_month: -1,
    chat_messages_per_project: -1,
    retention_days: -1,
    collaboration: true,
    monitoring: true,
  },
};

export const VALID_PAID_TIERS = ['basic', 'premium', 'enterprise'] as const;
export type PaidTier = (typeof VALID_PAID_TIERS)[number];

export const TIER_HIERARCHY: Record<string, number> = {
  free: 0,
  basic: 1,
  premium: 2,
  enterprise: 3,
};
