import {
  getNextProviderForFailover,
  recordProviderFailover,
  recordProviderFallbackUsed,
  recordProviderSkipped,
  resolveLLMMetricErrorReason,
} from './llm-observability.metrics';

describe('LLM observability metrics', () => {
  it('maps rate-limit errors to a closed reason label', () => {
    const error = Object.assign(new Error('rate limited'), {
      name: 'LLMRateLimitError',
      code: 'RATE_LIMITED',
    });

    expect(resolveLLMMetricErrorReason(error)).toBe('rate_limit');
  });

  it('maps timeout errors to a closed reason label', () => {
    const error = Object.assign(new Error('timeout'), {
      name: 'LLMProviderTimeoutError',
    });

    expect(resolveLLMMetricErrorReason(error)).toBe('timeout');
  });

  it('maps provider validation and budget errors to closed reason labels', () => {
    expect(
      resolveLLMMetricErrorReason(
        Object.assign(new Error('Validation error for google'), {
          name: 'LLMProviderValidationError',
        })
      )
    ).toBe('provider_validation');
    expect(
      resolveLLMMetricErrorReason(
        Object.assign(new Error('project budget exceeded'), {
          name: 'LLMBudgetExceededError',
        })
      )
    ).toBe('budget_exceeded');
  });

  it('maps remaining known provider error classes to closed reason labels', () => {
    expect(
      resolveLLMMetricErrorReason(
        Object.assign(new Error('service unavailable'), {
          name: 'LLMServiceUnavailableError',
        })
      )
    ).toBe('service_unavailable');
    expect(
      resolveLLMMetricErrorReason(
        Object.assign(new Error('quota exceeded'), {
          name: 'LLMResourceLimitError',
        })
      )
    ).toBe('resource_limit');
    expect(
      resolveLLMMetricErrorReason(
        Object.assign(new Error('all failed'), {
          name: 'LLMAllProvidersFailedError',
        })
      )
    ).toBe('all_providers_failed');
    expect(
      resolveLLMMetricErrorReason(
        Object.assign(new Error('schema failed'), {
          name: 'LLMSchemaValidationError',
        })
      )
    ).toBe('output_validation');
    expect(
      resolveLLMMetricErrorReason(
        new Error('Schema validation failed: missing field')
      )
    ).toBe('output_validation');
    expect(
      resolveLLMMetricErrorReason(
        new Error('JSON parse failed after provider response')
      )
    ).toBe('output_validation');
    expect(
      resolveLLMMetricErrorReason(
        Object.assign(new Error('permanent failure'), {
          name: 'LLMPermanentError',
        })
      )
    ).toBe('permanent');
  });

  it('uses a generic reason when an error has no name or structured code', () => {
    const error = new Error('unexpected failure');
    error.name = '';

    expect(resolveLLMMetricErrorReason(error)).toBe('unknown');
  });

  it('maps generic provider errors without a narrower class to provider_error', () => {
    const error = new Error('provider failed unexpectedly');
    error.name = '';

    expect(resolveLLMMetricErrorReason(error)).toBe('provider_error');
  });

  it('returns the next provider in the configured failover chain', () => {
    expect(
      getNextProviderForFailover(['google', 'groq', 'openrouter'], 'google')
    ).toBe('groq');
    expect(
      getNextProviderForFailover(['google', 'groq', 'openrouter'], 'openrouter')
    ).toBeUndefined();
    expect(
      getNextProviderForFailover(['google', 'groq'], 'openai')
    ).toBeUndefined();
  });

  it('emits low-cardinality provider failover labels', () => {
    const metrics = { increment: jest.fn() };
    const error = Object.assign(new Error('unauthorized'), {
      name: 'LLMProviderValidationError',
    });

    recordProviderFailover(metrics, {
      providersToTry: ['google', 'groq', 'openrouter'],
      fromProvider: 'google',
      primaryProvider: 'google',
      error,
    });

    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_provider_failover_total',
      {
        from_provider: 'google',
        to_provider: 'groq',
        primary_provider: 'google',
        reason: 'provider_validation',
      }
    );
  });

  it('records fallback provider usage separately from failed attempts', () => {
    const metrics = { increment: jest.fn() };

    recordProviderFallbackUsed(metrics, {
      primaryProvider: 'google',
      provider: 'groq',
    });

    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_provider_fallback_used_total',
      {
        primary_provider: 'google',
        provider: 'groq',
      }
    );
  });

  it('uses none when there is no remaining provider to fail over to', () => {
    const metrics = { increment: jest.fn() };

    recordProviderFailover(metrics, {
      providersToTry: ['google'],
      fromProvider: 'google',
      primaryProvider: 'google',
      error: new Error('all providers exhausted'),
    });

    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_provider_failover_total',
      expect.objectContaining({
        to_provider: 'none',
      })
    );
  });

  it('emits skip metrics for provider-chain movement before a provider call', () => {
    const metrics = { increment: jest.fn() };

    recordProviderSkipped(metrics, {
      providersToTry: ['google', 'groq', 'openrouter'],
      provider: 'google',
      primaryProvider: 'google',
      reason: 'circuit_open',
    });

    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_provider_skipped_total',
      {
        provider: 'google',
        to_provider: 'groq',
        primary_provider: 'google',
        reason: 'circuit_open',
      }
    );
  });

  it('is a no-op when no metrics sink is wired', () => {
    expect(() =>
      recordProviderFailover(undefined, {
        providersToTry: ['google'],
        fromProvider: 'google',
        primaryProvider: 'google',
        error: new Error('failed'),
      })
    ).not.toThrow();
    expect(() =>
      recordProviderFallbackUsed(undefined, {
        primaryProvider: 'google',
        provider: 'groq',
      })
    ).not.toThrow();
    expect(() =>
      recordProviderSkipped(undefined, {
        providersToTry: ['google'],
        provider: 'google',
        primaryProvider: 'google',
        reason: 'provider_unavailable',
      })
    ).not.toThrow();
  });
});
