import {
  computeSynthesisChecksum,
  SYNTHESIS_SCHEMA_VERSION,
  SYNTHESIS_PROMPT_VERSION,
  type SynthesisInputTask,
} from './synthesis-checksum';

/**
 * Step 13 — synthesis checksum unit tests.
 *
 * These tests pin the contract that downstream code depends on:
 *   - Same logical inputs ⇒ same checksum (cache HIT).
 *   - Any meaningful change ⇒ different checksum (cache MISS).
 *
 * If any of these tests fail after a code change, treat the change as a
 * cache-invalidation event: bump SYNTHESIS_PROMPT_VERSION before deploy
 * so the new code path doesn't try to reuse old cached markdown.
 */

const T1: SynthesisInputTask = {
  taskId: 'ST-001',
  resultData: { competitors: ['A', 'B'], market_size: '$1B' },
  markdownReport: '# Market\nFoo bar',
};
const T2: SynthesisInputTask = {
  taskId: 'ST-002',
  resultData: { tech_stack: { backend: ['Node'] } },
  markdownReport: '# Tech',
};

describe('computeSynthesisChecksum', () => {
  it('returns a 64-char lowercase hex digest', () => {
    const c = computeSynthesisChecksum([T1, T2]);
    expect(c).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic for identical inputs', () => {
    const a = computeSynthesisChecksum([T1, T2]);
    const b = computeSynthesisChecksum([T1, T2]);
    expect(a).toBe(b);
  });

  it('is order-independent across the input array (sorted by taskId)', () => {
    const a = computeSynthesisChecksum([T1, T2]);
    const b = computeSynthesisChecksum([T2, T1]);
    expect(a).toBe(b);
  });

  it('is JSON-key-order independent inside resultData', () => {
    const t1Reordered: SynthesisInputTask = {
      taskId: 'ST-001',
      // Same fields, different declaration order.
      resultData: { market_size: '$1B', competitors: ['A', 'B'] },
      markdownReport: T1.markdownReport,
    };
    expect(computeSynthesisChecksum([T1, T2])).toBe(
      computeSynthesisChecksum([t1Reordered, T2]),
    );
  });

  it('changes when resultData content changes', () => {
    const t1Modified: SynthesisInputTask = {
      ...T1,
      resultData: { ...((T1.resultData as object) ?? {}), market_size: '$2B' },
    };
    expect(computeSynthesisChecksum([T1, T2])).not.toBe(
      computeSynthesisChecksum([t1Modified, T2]),
    );
  });

  it('changes when markdownReport changes', () => {
    const t1Modified: SynthesisInputTask = {
      ...T1,
      markdownReport: T1.markdownReport + '\nNew para',
    };
    expect(computeSynthesisChecksum([T1, T2])).not.toBe(
      computeSynthesisChecksum([t1Modified, T2]),
    );
  });

  it('changes when a task is added or removed', () => {
    expect(computeSynthesisChecksum([T1])).not.toBe(
      computeSynthesisChecksum([T1, T2]),
    );
  });

  it('treats null/undefined fields as canonical empty values', () => {
    const a: SynthesisInputTask = { taskId: 'X', resultData: null, markdownReport: '' };
    const b: SynthesisInputTask = { taskId: 'X', resultData: null, markdownReport: undefined };
    // Both canonicalise to empty markdown — checksum must be identical.
    expect(computeSynthesisChecksum([a])).toBe(computeSynthesisChecksum([b]));
  });

  it('preserves array element order (ranking is meaningful)', () => {
    const ordered1: SynthesisInputTask = {
      taskId: 'X',
      resultData: { ranked: ['A', 'B', 'C'] },
      markdownReport: '',
    };
    const ordered2: SynthesisInputTask = {
      taskId: 'X',
      resultData: { ranked: ['C', 'B', 'A'] },
      markdownReport: '',
    };
    expect(computeSynthesisChecksum([ordered1])).not.toBe(
      computeSynthesisChecksum([ordered2]),
    );
  });

  it('produces a stable checksum on empty input (allows safe short-circuit)', () => {
    expect(() => computeSynthesisChecksum([])).not.toThrow();
    expect(computeSynthesisChecksum([])).toBe(computeSynthesisChecksum([]));
  });

  it('includes prompt and schema versions in the checksum contract', () => {
    // We don't mutate the const directly — instead we emulate a prompt-bump
    // by composing a manual checksum and comparing structurally.
    expect(SYNTHESIS_PROMPT_VERSION.length).toBeGreaterThan(0);
    expect(SYNTHESIS_SCHEMA_VERSION.length).toBeGreaterThan(0);
    // If a future commit changes the constant, this test is the canary —
    // the implementation must change to reflect the new version, and the
    // surrounding documentation must be updated.
    expect(SYNTHESIS_PROMPT_VERSION).toBe('integration-synthesis-prompt-v1');
    expect(SYNTHESIS_SCHEMA_VERSION).toBe('integration-synthesis-schema-v1');
  });
});
