import { getTierQueuePriority, normalizeResearchTier } from './queue-priority';

describe('Step 10 — tier-aware queue priority', () => {
  it('gives higher product tiers lower BullMQ priority numbers', () => {
    expect(getTierQueuePriority('enterprise')).toBeLessThan(getTierQueuePriority('premium'));
    expect(getTierQueuePriority('premium')).toBeLessThan(getTierQueuePriority('basic'));
    expect(getTierQueuePriority('basic')).toBeLessThan(getTierQueuePriority('free'));
  });

  it('normalizes unknown or missing tiers to free', () => {
    expect(normalizeResearchTier(undefined)).toBe('free');
    expect(normalizeResearchTier('unknown')).toBe('free');
    expect(getTierQueuePriority('unknown')).toBe(getTierQueuePriority('free'));
  });
});
