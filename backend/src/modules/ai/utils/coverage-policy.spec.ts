import {
  requiredTagsFor,
  requiredTagsForTier,
  missingTags,
  defaultTaskFor,
  detectAgentSkew,
} from './coverage-policy';
import { COVERAGE_TAGS } from '../validation/schemas/agent-output.schemas';

/**
 * Step 11 — Coverage Policy unit tests
 *
 * The policy is the deterministic floor for what a research project MUST
 * cover. These tests assert that the floor:
 *   - is industry- and intent-aware
 *   - never drops below the minimum-viable-report set
 *   - identifies missing coverage correctly (set arithmetic)
 *   - surfaces agent skew (>50% concentration)
 *
 * If any of these fail we are at risk of shipping hollow reports — the
 * exact failure mode v0 produced when the PM AI was uncertain.
 */
describe('coverage-policy', () => {
  describe('requiredTagsFor', () => {
    it('always includes market, tech, risk for any known intent', () => {
      for (const intent of [
        'launch',
        'pivot',
        'expand',
        'investigate',
        'fundraise',
      ]) {
        const tags = requiredTagsFor(intent, undefined);
        expect(tags).toEqual(
          expect.arrayContaining(['market', 'tech', 'risk'])
        );
      }
    });

    it('launch/expand intents add gtm, consumer, financial', () => {
      for (const intent of ['launch', 'expand']) {
        const tags = requiredTagsFor(intent, undefined);
        expect(tags).toEqual(
          expect.arrayContaining(['gtm', 'consumer', 'financial'])
        );
      }
    });

    it('fundraise adds osint and financial (investors expect both)', () => {
      const tags = requiredTagsFor('fundraise', undefined);
      expect(tags).toEqual(
        expect.arrayContaining(['financial', 'osint', 'consumer', 'gtm'])
      );
    });

    it('removes OSINT from the required floor below Premium+', () => {
      expect(
        requiredTagsForTier('fundraise', undefined, 'basic')
      ).not.toContain('osint');
      expect(requiredTagsForTier('fundraise', undefined, 'premium')).toContain(
        'osint'
      );
    });

    it('investigate is the minimum scope (no gtm/financial)', () => {
      const tags = requiredTagsFor('investigate', undefined);
      expect(tags).toEqual(['market', 'tech', 'risk']);
      expect(tags).not.toContain('gtm');
      expect(tags).not.toContain('financial');
    });

    it('regulated industries always add `regulatory`', () => {
      const cases = [
        ['launch', 'Healthcare'],
        ['pivot', 'fintech'],
        ['expand', 'medical devices'],
        ['fundraise', 'pharmaceutical research'],
        ['investigate', 'defense'],
      ];
      for (const [intent, industry] of cases) {
        const tags = requiredTagsFor(intent, industry);
        expect(tags).toContain('regulatory');
      }
    });

    it('does NOT add regulatory for clearly non-regulated industries', () => {
      const tags = requiredTagsFor('launch', 'social media SaaS for hobbyists');
      expect(tags).not.toContain('regulatory');
    });

    it('falls back to a conservative full set for unknown intent', () => {
      const tags = requiredTagsFor('completely-unknown-intent', undefined);
      expect(tags).toEqual(
        expect.arrayContaining([
          'market',
          'tech',
          'risk',
          'gtm',
          'consumer',
          'financial',
        ])
      );
    });

    it('handles null/empty inputs without throwing', () => {
      expect(() => requiredTagsFor(null, null)).not.toThrow();
      expect(() => requiredTagsFor('', '')).not.toThrow();
      expect(requiredTagsFor(undefined, undefined).length).toBeGreaterThan(0);
    });

    it('does not double-add `regulatory` when intent already includes it', () => {
      // No intent template includes `regulatory` today, but if one is added
      // later the helper must not duplicate. Manufacture by stubbing input.
      // (We re-derive from a regulated industry to exercise the dedupe path.)
      const tags = requiredTagsFor('launch', 'health');
      const regulatoryCount = tags.filter(t => t === 'regulatory').length;
      expect(regulatoryCount).toBe(1);
    });

    it('only emits values from the closed enum', () => {
      const enumSet = new Set<string>(COVERAGE_TAGS);
      const tags = requiredTagsFor('launch', 'healthcare');
      for (const t of tags) {
        expect(enumSet.has(t)).toBe(true);
      }
    });
  });

  describe('missingTags', () => {
    it('returns empty when union covers required', () => {
      const result = missingTags(
        ['market', 'tech', 'risk'],
        [['market', 'risk'], ['tech']]
      );
      expect(result).toEqual([]);
    });

    it('returns the gap when coverage is partial', () => {
      const result = missingTags(
        ['market', 'tech', 'regulatory', 'risk'],
        [['market'], ['tech']]
      );
      expect(result).toEqual(['regulatory', 'risk']);
    });

    it('returns full required when no tasks have any tags', () => {
      const result = missingTags(['market', 'tech'], [[], []]);
      expect(result).toEqual(['market', 'tech']);
    });

    it('treats coverage as a set (duplicates do not matter)', () => {
      const result = missingTags(
        ['market', 'tech'],
        [['market', 'market'], ['market']]
      );
      expect(result).toEqual(['tech']);
    });
  });

  describe('defaultTaskFor', () => {
    it('returns a backup task template for every required tag', () => {
      for (const tag of COVERAGE_TAGS) {
        const tpl = defaultTaskFor(tag);
        expect(tpl.assigned_agent).toBe('backup_agent');
        expect(tpl.coverage_tags).toContain(tag);
        expect(tpl.task_name.length).toBeGreaterThan(0);
      }
    });
  });

  describe('detectAgentSkew', () => {
    it('returns null for an empty task list', () => {
      expect(detectAgentSkew([])).toBeNull();
    });

    it('returns null when the most-loaded agent is at the threshold', () => {
      // 50% exactly is allowed — only STRICTLY > 50% triggers the warning.
      const tasks = [
        { assigned_agent: 'a' },
        { assigned_agent: 'a' },
        { assigned_agent: 'b' },
        { assigned_agent: 'c' },
      ];
      expect(detectAgentSkew(tasks)).toBeNull();
    });

    it('flags the dominant agent when it exceeds the threshold', () => {
      const tasks = [
        { assigned_agent: 'backup_agent' },
        { assigned_agent: 'backup_agent' },
        { assigned_agent: 'backup_agent' },
        { assigned_agent: 'market_intelligence_ai' },
      ];
      const result = detectAgentSkew(tasks);
      expect(result).toEqual({ agent: 'backup_agent', share: 0.75 });
    });

    it('honours a custom threshold', () => {
      const tasks = [
        { assigned_agent: 'a' },
        { assigned_agent: 'a' },
        { assigned_agent: 'b' },
      ];
      // 2/3 > 0.5 → flagged at default; below 0.7 it should NOT flag.
      expect(detectAgentSkew(tasks)).not.toBeNull();
      expect(detectAgentSkew(tasks, 0.7)).toBeNull();
    });
  });
});
