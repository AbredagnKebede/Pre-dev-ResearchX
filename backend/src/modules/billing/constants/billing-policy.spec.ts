import {
  grantsPaidEntitlements,
  limitsForTier,
  normalizeSubscriptionStatus,
} from './billing-policy';

describe('billing policy helpers', () => {
  it('normalizes legacy trial status and checks entitlement states', () => {
    expect(normalizeSubscriptionStatus('trial')).toBe('trialing');
    expect(normalizeSubscriptionStatus('active')).toBe('active');
    expect(grantsPaidEntitlements('trial')).toBe(true);
    expect(grantsPaidEntitlements('trialing')).toBe(true);
    expect(grantsPaidEntitlements('past_due')).toBe(false);
  });

  it('returns free limits for unknown tiers', () => {
    expect(limitsForTier('unknown')).toMatchObject({
      researches_per_month: 1,
      chat_messages_per_project: 50,
    });
  });
});
