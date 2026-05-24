/**
 * Targeted tests for the `LLMProviderKeysExhaustedError` contract that the
 * adapter and the keypool service both rely on. The full error hierarchy is
 * covered by the predicate-level tests in `key-pool.service.spec.ts`; this
 * file pins the specific invariants that PR 4 introduced.
 */

import {
  LLMProviderKeysExhaustedError,
  LLMRateLimitError,
  LLMRateLimiterTimeoutError,
  isRetryableError,
  shouldFailover,
} from './llm.errors';

describe('LLMProviderKeysExhaustedError', () => {
  const snapshot = {
    provider: 'google',
    total: 5,
    available: 0,
    cooling: 3,
    long_cool: 1,
    revoked: 1,
  };

  it('is NOT retryable (the adapter skips its inner retry-with-backoff)', () => {
    const err = new LLMProviderKeysExhaustedError('google', snapshot);
    expect(err.retryable).toBe(false);
    expect(isRetryableError(err)).toBe(false);
  });

  it('still routes through `shouldFailover` (cross-provider failover keeps working)', () => {
    const err = new LLMProviderKeysExhaustedError('google', snapshot);
    expect(shouldFailover(err)).toBe(true);
  });

  it('inherits from `LLMRateLimitError` so existing `instanceof` checks still match', () => {
    const err = new LLMProviderKeysExhaustedError('google', snapshot);
    expect(err).toBeInstanceOf(LLMRateLimitError);
  });

  it('carries the provider name and snapshot for forensic logging', () => {
    const err = new LLMProviderKeysExhaustedError('groq', {
      ...snapshot,
      provider: 'groq',
    });
    expect(err.provider).toBe('groq');
    expect(err.snapshot.cooling).toBe(3);
  });

  it('serialises a human-readable summary in `.message`', () => {
    const err = new LLMProviderKeysExhaustedError('openrouter', {
      ...snapshot,
      provider: 'openrouter',
    });
    expect(err.message).toContain('openrouter');
    expect(err.message).toContain('available=0');
    expect(err.message).toContain('cooling=3');
    expect(err.message).toContain('revoked=1');
  });

  it('has name "LLMProviderKeysExhaustedError" — distinct from parent so the adapter\'s legacy `recordRateLimitError` branch (gated on err.name === "LLMRateLimitError") does NOT fire', () => {
    const err = new LLMProviderKeysExhaustedError('google', snapshot);
    expect(err.name).toBe('LLMProviderKeysExhaustedError');
  });
});

describe('LLMRateLimiterTimeoutError', () => {
  it('is retryable and failoverable because acquisition starvation is transient', () => {
    const err = new LLMRateLimiterTimeoutError(
      'google',
      'LLM concurrency acquisition timeout for google tenant project-1'
    );

    expect(err.retryable).toBe(true);
    expect(isRetryableError(err)).toBe(true);
    expect(shouldFailover(err)).toBe(true);
    expect(err.provider).toBe('google');
  });
});
