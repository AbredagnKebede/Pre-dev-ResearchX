export type ResearchTier = 'free' | 'basic' | 'premium' | 'enterprise';

const TIER_PRIORITY: Record<ResearchTier, number> = {
  enterprise: 1,
  premium: 2,
  basic: 5,
  free: 10,
};

export function normalizeResearchTier(tier: string | null | undefined): ResearchTier {
  const normalized = (tier ?? 'free').toLowerCase();
  return ['free', 'basic', 'premium', 'enterprise'].includes(normalized)
    ? (normalized as ResearchTier)
    : 'free';
}

export function getTierQueuePriority(tier: string | null | undefined): number {
  return TIER_PRIORITY[normalizeResearchTier(tier)];
}
