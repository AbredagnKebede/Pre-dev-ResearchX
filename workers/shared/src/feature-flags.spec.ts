/**
 * Feature flag parser tests. Flags drive every Sprint 1–2 rollback path so a
 * regression here would silently re-enable broken code in production. Pin
 * the truthy/falsy mapping and the default-OFF behaviour for Sprint 2
 * (production-gated) flags.
 */

import { readResilienceFlags } from './feature-flags';

describe('readResilienceFlags', () => {
  const ORIGINAL_ENV = { ...process.env };

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  test('Sprint 2 flags default OFF (production-gated rollouts)', () => {
    delete process.env.RESILIENCE_V1_SHARED_SERVICES;
    delete process.env.RESILIENCE_V1_BUDGET;
    delete process.env.RESILIENCE_V1_COVERAGE;
    delete process.env.RESILIENCE_V1_SYNTHESIS_CHECKSUM;

    const flags = readResilienceFlags();

    expect(flags.SHARED_SERVICES).toBe(false);
    expect(flags.BUDGET).toBe(false);
    expect(flags.COVERAGE).toBe(false);
    expect(flags.SYNTHESIS_CHECKSUM).toBe(false);
  });

  test('Sprint 1 flags default ON (already-shipped fixes; rollback only)', () => {
    delete process.env.RESILIENCE_V1_RECLAIM;
    delete process.env.RESILIENCE_V1_SUBSTATES;
    delete process.env.RESILIENCE_V1_RECONCILER_ACT;

    const flags = readResilienceFlags();

    expect(flags.RECLAIM).toBe(true);
    expect(flags.SUBSTATES).toBe(true);
    expect(flags.RECONCILER_ACT).toBe(true);
  });

  test.each([
    ['1', true],
    ['true', true],
    ['TRUE', true],
    ['  true  ', true],
    ['yes', true],
    ['on', true],
    ['0', false],
    ['false', false],
    ['off', false],
    ['no', false],
    ['', false], // empty string treated as unset → fall through to default OFF
    ['anything', false],
  ])('parses %s as %s for SHARED_SERVICES', (raw, expected) => {
    process.env.RESILIENCE_V1_SHARED_SERVICES = raw;
    const flags = readResilienceFlags();
    expect(flags.SHARED_SERVICES).toBe(expected);
  });

  test('explicit OFF overrides Sprint 1 default ON (emergency rollback)', () => {
    process.env.RESILIENCE_V1_RECLAIM = 'false';
    expect(readResilienceFlags().RECLAIM).toBe(false);
  });
});
