import { TIER_HIERARCHY } from '../../billing/constants/tier-limits';
import type { CoverageTag } from '../validation/schemas/agent-output.schemas';

export const AGENT_ENTITLEMENT_REQUIRED_CODE = 'AGENT_ENTITLEMENT_REQUIRED';
export const OSINT_AGENT_ID = 'osint_ai';
export const OSINT_COVERAGE_TAG: CoverageTag = 'osint';
export const OSINT_ROUTING_FALLBACK_AGENT_ID = 'market_intelligence_ai';
export const OSINT_MINIMUM_TIER = 'premium';

export interface SubscriptionTierRecord {
  tier?: string | null;
}

export class AgentEntitlementError extends Error {
  readonly retryable = false;
  readonly code = AGENT_ENTITLEMENT_REQUIRED_CODE;

  constructor(
    public readonly agentId: string,
    public readonly currentTier: string,
    public readonly requiredTier: string
  ) {
    super(
      `Agent ${agentId} requires ${requiredTier} tier or higher; current tier is ${currentTier}`
    );
    this.name = 'AgentEntitlementError';
  }
}

export function resolveTierFromSubscriptions(
  subscriptions: readonly SubscriptionTierRecord[] | null | undefined
): string {
  return subscriptions?.[0]?.tier || 'free';
}

export function canAccessAgent(
  agentId: string,
  tier: string | null | undefined
): boolean {
  if (agentId !== OSINT_AGENT_ID) {
    return true;
  }

  const userLevel = TIER_HIERARCHY[tier || 'free'] ?? 0;
  const requiredLevel =
    TIER_HIERARCHY[OSINT_MINIMUM_TIER] ?? Number.MAX_SAFE_INTEGER;
  return userLevel >= requiredLevel;
}

export function canAccessCoverageTag(
  tag: CoverageTag | string,
  tier: string | null | undefined
): boolean {
  if (tag !== OSINT_COVERAGE_TAG) {
    return true;
  }

  return canAccessAgent(OSINT_AGENT_ID, tier);
}

export function filterCoverageTagsByTier<T extends string>(
  tags: readonly T[] | null | undefined,
  tier: string | null | undefined
): T[] {
  return (tags ?? []).filter(tag => canAccessCoverageTag(tag, tier));
}

export interface AgentRoutingDecision {
  agentId: string;
  changed: boolean;
  originalAgentId: string;
}

export function routeAgentForTier(
  agentId: string,
  tier: string | null | undefined
): AgentRoutingDecision {
  if (canAccessAgent(agentId, tier)) {
    return { agentId, changed: false, originalAgentId: agentId };
  }

  return {
    agentId: OSINT_ROUTING_FALLBACK_AGENT_ID,
    changed: true,
    originalAgentId: agentId,
  };
}

export function assertAgentAccess(
  agentId: string,
  tier: string | null | undefined
): void {
  const resolvedTier = tier || 'free';
  if (!canAccessAgent(agentId, resolvedTier)) {
    throw new AgentEntitlementError(agentId, resolvedTier, OSINT_MINIMUM_TIER);
  }
}
