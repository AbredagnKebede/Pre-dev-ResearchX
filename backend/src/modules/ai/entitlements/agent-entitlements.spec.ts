import {
  AGENT_ENTITLEMENT_REQUIRED_CODE,
  AgentEntitlementError,
  assertAgentAccess,
  canAccessAgent,
  canAccessCoverageTag,
  filterCoverageTagsByTier,
  resolveTierFromSubscriptions,
  routeAgentForTier,
} from './agent-entitlements';

describe('agent entitlements', () => {
  it('allows non-OSINT agents for every tier', () => {
    expect(canAccessAgent('market_intelligence_ai', 'free')).toBe(true);
    expect(canAccessAgent('backup_agent', undefined)).toBe(true);
  });

  it('denies OSINT below Premium+ and defaults missing tier to free', () => {
    expect(canAccessAgent('osint_ai', undefined)).toBe(false);
    expect(canAccessAgent('osint_ai', 'free')).toBe(false);
    expect(canAccessAgent('osint_ai', 'basic')).toBe(false);
  });

  it('allows OSINT for premium and enterprise tiers', () => {
    expect(canAccessAgent('osint_ai', 'premium')).toBe(true);
    expect(canAccessAgent('osint_ai', 'enterprise')).toBe(true);
  });

  it('filters OSINT coverage tags below Premium+', () => {
    expect(canAccessCoverageTag('osint', 'basic')).toBe(false);
    expect(canAccessCoverageTag('market', 'basic')).toBe(true);
    expect(filterCoverageTagsByTier(['market', 'osint'], 'free')).toEqual([
      'market',
    ]);
    expect(filterCoverageTagsByTier(['market', 'osint'], 'premium')).toEqual([
      'market',
      'osint',
    ]);
  });

  it('routes unauthorized OSINT assignments to market intelligence', () => {
    expect(routeAgentForTier('osint_ai', 'free')).toMatchObject({
      agentId: 'market_intelligence_ai',
      changed: true,
      originalAgentId: 'osint_ai',
    });
    expect(routeAgentForTier('osint_ai', 'premium')).toMatchObject({
      agentId: 'osint_ai',
      changed: false,
    });
  });

  it('throws a permanent entitlement error with a stable code', () => {
    expect(() => assertAgentAccess('osint_ai', 'basic')).toThrow(AgentEntitlementError);

    try {
      assertAgentAccess('osint_ai', 'basic');
    } catch (error) {
      expect(error).toMatchObject({
        code: AGENT_ENTITLEMENT_REQUIRED_CODE,
        retryable: false,
        agentId: 'osint_ai',
        currentTier: 'basic',
        requiredTier: 'premium',
      });
    }
  });

  it('resolves missing subscription data as free', () => {
    expect(resolveTierFromSubscriptions(undefined)).toBe('free');
    expect(resolveTierFromSubscriptions([])).toBe('free');
    expect(resolveTierFromSubscriptions([{ tier: 'premium' }])).toBe('premium');
  });
});
