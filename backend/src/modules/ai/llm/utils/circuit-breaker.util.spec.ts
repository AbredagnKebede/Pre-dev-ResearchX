/**
 * Regression tests for the in-process ProviderCircuitBreaker after the
 * Step 8 async-interface refactor. The breaker's behaviour is unchanged
 * vs v0; these tests pin the contract so a future refactor that breaks
 * the cooldown / threshold logic fails fast.
 */

import { ProviderCircuitBreaker } from './circuit-breaker.util';

describe('ProviderCircuitBreaker (in-process)', () => {
  test('starts closed and reports available for unknown providers', async () => {
    const cb = new ProviderCircuitBreaker();
    expect(await cb.isAvailable('google')).toBe(true);
    expect(await cb.getState('google')).toBe('closed');
  });

  test('transitions closed → open after threshold consecutive failures', async () => {
    const cb = new ProviderCircuitBreaker({
      failureThreshold: 3,
      recoveryTimeoutMs: 10_000,
    });

    await cb.recordFailure('google');
    await cb.recordFailure('google');
    expect(await cb.getState('google')).toBe('closed');
    expect(await cb.isAvailable('google')).toBe(true);

    await cb.recordFailure('google');
    expect(await cb.getState('google')).toBe('open');
    expect(await cb.isAvailable('google')).toBe(false);
  });

  test('recordSuccess resets failure counter and closes the breaker', async () => {
    const cb = new ProviderCircuitBreaker({ failureThreshold: 3 });

    await cb.recordFailure('google');
    await cb.recordFailure('google');
    await cb.recordSuccess('google');

    // Counter should be back to 0; one more failure must NOT trip the threshold.
    await cb.recordFailure('google');
    expect(await cb.getState('google')).toBe('closed');
  });

  test('open → half_open after recoveryTimeoutMs, then closed on probe success', async () => {
    jest.useFakeTimers();
    try {
      const cb = new ProviderCircuitBreaker({
        failureThreshold: 1,
        recoveryTimeoutMs: 1_000,
      });

      await cb.recordFailure('google');
      expect(await cb.getState('google')).toBe('open');
      expect(await cb.isAvailable('google')).toBe(false);

      jest.advanceTimersByTime(1_500);

      // First call after cooldown flips state in-place to half_open and lets
      // the caller through as the probe.
      expect(await cb.isAvailable('google')).toBe(true);
      expect(await cb.getState('google')).toBe('half_open');

      await cb.recordSuccess('google');
      expect(await cb.getState('google')).toBe('closed');
    } finally {
      jest.useRealTimers();
    }
  });

  test('half_open + recordFailure re-opens with a fresh cooldown', async () => {
    jest.useFakeTimers();
    try {
      const cb = new ProviderCircuitBreaker({
        failureThreshold: 1,
        recoveryTimeoutMs: 1_000,
      });

      await cb.recordFailure('google');
      jest.advanceTimersByTime(1_500);
      await cb.isAvailable('google'); // flips to half_open

      await cb.recordFailure('google');
      expect(await cb.getState('google')).toBe('open');
      expect(await cb.isAvailable('google')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  test('per-provider isolation: opening google does not affect groq', async () => {
    const cb = new ProviderCircuitBreaker({ failureThreshold: 1 });

    await cb.recordFailure('google');
    expect(await cb.isAvailable('google')).toBe(false);
    expect(await cb.isAvailable('groq')).toBe(true);
  });

  test('getStats exposes per-provider state for observability', async () => {
    const cb = new ProviderCircuitBreaker({ failureThreshold: 2 });

    await cb.recordFailure('google');
    await cb.recordFailure('google');
    await cb.recordFailure('groq');

    const stats = cb.getStats();
    expect(stats.google).toEqual({ state: 'open', failures: 2 });
    expect(stats.groq).toEqual({ state: 'closed', failures: 1 });
  });
});
