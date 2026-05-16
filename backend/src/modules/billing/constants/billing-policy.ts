import { TIER_LIMITS, TierLimits } from './tier-limits';

export const ENTITLEMENT_STATUSES = ['active', 'trialing', 'trial'] as const;
export const CURRENT_SUBSCRIPTION_STATUSES = [
  'active',
  'trialing',
  'past_due',
  'checkout_pending',
] as const;

export type EntitlementStatus = (typeof ENTITLEMENT_STATUSES)[number];

export function normalizeSubscriptionStatus(status: string): string {
  return status === 'trial' ? 'trialing' : status;
}

export function grantsPaidEntitlements(status: string): boolean {
  return (ENTITLEMENT_STATUSES as readonly string[]).includes(
    normalizeSubscriptionStatus(status)
  );
}

export function limitsForTier(tier: string): TierLimits {
  return TIER_LIMITS[tier] || TIER_LIMITS.free!;
}
