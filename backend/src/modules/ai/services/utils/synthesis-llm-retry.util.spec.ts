import {
  LLMAllProvidersFailedError,
  LLMOutputValidationError,
  LLMProviderKeysExhaustedError,
  LLMProviderValidationError,
  LLMPermanentError,
  LLMTimeoutError,
} from '../../llm/errors/llm.errors';
import { INTEGRATION_AI_CONFIG } from '../config/integration-ai.config';
import {
  callWithTransientLlmRetry,
  getSynthesisLlmRetryConfig,
  isTransientLlmCapacityFailure,
  resolveTransientRetryDelayMs,
} from './synthesis-llm-retry.util';

describe('synthesis-llm-retry.util', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    jest.useFakeTimers();
    process.env = { ...ORIGINAL_ENV };
    delete process.env.SYNTHESIS_LLM_MAX_RETRIES;
    delete process.env.SYNTHESIS_LLM_RETRY_BASE_DELAY_MS;
    delete process.env.SYNTHESIS_LLM_RETRY_MAX_DELAY_MS;
  });

  afterEach(() => {
    jest.useRealTimers();
    process.env = ORIGINAL_ENV;
  });

  describe('isTransientLlmCapacityFailure', () => {
    it('treats all-providers-failed as transient', () => {
      expect(
        isTransientLlmCapacityFailure(
          new LLMAllProvidersFailedError([
            { provider: 'google', error: new Error('timeout') },
          ])
        )
      ).toBe(true);
    });

    it('treats keys-exhausted as transient', () => {
      const error = new LLMProviderKeysExhaustedError(
        'google',
        {
          provider: 'google',
          total: 5,
          available: 0,
          cooling: 5,
          long_cool: 0,
          revoked: 0,
        },
        20
      );
      expect(isTransientLlmCapacityFailure(error)).toBe(true);
    });

    it('does not treat validation errors as transient', () => {
      expect(
        isTransientLlmCapacityFailure(
          new LLMProviderValidationError('google', 'denied', 403)
        )
      ).toBe(false);
    });

    it('does not treat permanent errors as transient', () => {
      expect(
        isTransientLlmCapacityFailure(
          new LLMPermanentError('bad key', 'google')
        )
      ).toBe(false);
    });

    it('does not treat generic errors as transient', () => {
      expect(
        isTransientLlmCapacityFailure(new Error('Holistic provider down'))
      ).toBe(false);
    });

    it('does not treat non-capacity LLMBaseError subclasses as transient', () => {
      expect(
        isTransientLlmCapacityFailure(
          new LLMOutputValidationError('invalid json', 2)
        )
      ).toBe(false);
    });

    it('does not treat non-error values as transient', () => {
      expect(isTransientLlmCapacityFailure('string failure')).toBe(false);
    });

    it('matches transient failures by error name heuristics', () => {
      const timeout = new Error('provider timed out');
      timeout.name = 'LLMTimeoutError';
      expect(isTransientLlmCapacityFailure(timeout)).toBe(true);
    });

    it('matches recoverable provider failure messages', () => {
      expect(
        isTransientLlmCapacityFailure(new Error('all LLM providers failed'))
      ).toBe(true);
    });
  });

  describe('resolveTransientRetryDelayMs', () => {
    const config = {
      maxRetries: 3,
      baseDelayMs: 15_000,
      maxDelayMs: 60_000,
    };

    it('uses exponential backoff from base delay', () => {
      expect(
        resolveTransientRetryDelayMs(
          new LLMTimeoutError('google', 1000),
          1,
          config
        )
      ).toBe(15_000);
      expect(
        resolveTransientRetryDelayMs(
          new LLMTimeoutError('google', 1000),
          2,
          config
        )
      ).toBe(30_000);
    });

    it('honors retryAfter from keys-exhausted errors', () => {
      const error = new LLMProviderKeysExhaustedError(
        'google',
        {
          provider: 'google',
          total: 5,
          available: 0,
          cooling: 5,
          long_cool: 0,
          revoked: 0,
        },
        20
      );
      expect(resolveTransientRetryDelayMs(error, 1, config)).toBe(20_000);
    });

    it('caps delay at maxDelayMs', () => {
      expect(
        resolveTransientRetryDelayMs(
          new LLMTimeoutError('google', 1000),
          5,
          config
        )
      ).toBe(60_000);
    });
  });

  describe('callWithTransientLlmRetry', () => {
    const config = {
      maxRetries: 3,
      baseDelayMs: 1_000,
      maxDelayMs: 5_000,
    };

    it('succeeds on first attempt without delay', async () => {
      const operation = jest.fn().mockResolvedValue('ok');

      await expect(
        callWithTransientLlmRetry({
          operation,
          config,
          component: 'holistic_analysis',
        })
      ).resolves.toBe('ok');

      expect(operation).toHaveBeenCalledTimes(1);
    });

    it('retries transient failures and eventually succeeds', async () => {
      const transient = new LLMAllProvidersFailedError([
        { provider: 'google', error: new Error('exhausted') },
      ]);
      const operation = jest
        .fn()
        .mockRejectedValueOnce(transient)
        .mockRejectedValueOnce(transient)
        .mockResolvedValueOnce('ok');

      const promise = callWithTransientLlmRetry({
        operation,
        config,
        component: 'executive_summary',
      });

      await jest.runAllTimersAsync();
      await expect(promise).resolves.toBe('ok');
      expect(operation).toHaveBeenCalledTimes(3);
    });

    it('throws after transient retries are exhausted', async () => {
      const transient = new LLMAllProvidersFailedError([
        { provider: 'google', error: new Error('busy') },
      ]);
      const operation = jest.fn().mockRejectedValue(transient);

      const promise = callWithTransientLlmRetry({
        operation,
        config,
        component: 'next_steps',
      });
      const assertion = expect(promise).rejects.toBe(transient);

      await jest.runAllTimersAsync();
      await assertion;
      expect(operation).toHaveBeenCalledTimes(3);
    });

    it('does not retry permanent errors', async () => {
      const permanent = new LLMPermanentError('invalid key', 'google');
      const operation = jest.fn().mockRejectedValue(permanent);

      await expect(
        callWithTransientLlmRetry({
          operation,
          config,
          component: 'benchmark_scores',
        })
      ).rejects.toBe(permanent);

      expect(operation).toHaveBeenCalledTimes(1);
    });

    it('invokes onRetry with the next attempt number and delay', async () => {
      const transient = new LLMAllProvidersFailedError([
        { provider: 'google', error: new Error('busy') },
      ]);
      const operation = jest
        .fn()
        .mockRejectedValueOnce(transient)
        .mockResolvedValueOnce('ok');
      const onRetry = jest.fn();

      const promise = callWithTransientLlmRetry({
        operation,
        config,
        component: 'holistic_analysis',
        onRetry,
      });

      await jest.runAllTimersAsync();
      await promise;

      expect(onRetry).toHaveBeenCalledWith(
        expect.objectContaining({
          component: 'holistic_analysis',
          attempt: 2,
          delayMs: 1_000,
          error: transient,
        })
      );
    });

    it('throws a wrapped error when maxRetries is zero', async () => {
      await expect(
        callWithTransientLlmRetry({
          operation: jest.fn(),
          config: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 },
          component: 'holistic_analysis',
        })
      ).rejects.toThrow('Synthesis LLM retry exhausted');
    });
  });

  describe('getSynthesisLlmRetryConfig', () => {
    it('reads optional env overrides', () => {
      process.env.SYNTHESIS_LLM_MAX_RETRIES = '5';
      process.env.SYNTHESIS_LLM_RETRY_BASE_DELAY_MS = '20000';
      process.env.SYNTHESIS_LLM_RETRY_MAX_DELAY_MS = '90000';

      expect(getSynthesisLlmRetryConfig()).toEqual({
        maxRetries: 5,
        baseDelayMs: 20_000,
        maxDelayMs: 90_000,
      });
    });

    it('ignores invalid env overrides', () => {
      process.env.SYNTHESIS_LLM_MAX_RETRIES = 'not-a-number';

      expect(getSynthesisLlmRetryConfig().maxRetries).toBe(
        INTEGRATION_AI_CONFIG.SYNTHESIS_LLM_MAX_RETRIES
      );
    });
  });
});
