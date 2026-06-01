import { retryWithBackoff } from './retry.util';
import type { RetryOptions } from '../types/llm.types';

function makeOptions(overrides: Partial<RetryOptions> = {}): RetryOptions {
  return {
    maxRetries: 3,
    baseDelayMs: 10,
    maxDelayMs: 1000,
    retryablePredicate: () => true,
    ...overrides,
  };
}

describe('retryWithBackoff — real timers', () => {
  it('should_return_value_when_fn_succeeds_on_first_attempt', async () => {
    const fn = jest.fn().mockResolvedValue('ok');
    const result = await retryWithBackoff(fn, makeOptions());

    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should_throw_last_error_when_max_retries_exhausted', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('always fails'));

    await expect(
      retryWithBackoff(fn, makeOptions({ maxRetries: 2 }))
    ).rejects.toThrow('always fails');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('should_not_retry_when_predicate_returns_false', async () => {
    const nonRetryable = new Error('validation error');
    const fn = jest.fn().mockRejectedValue(nonRetryable);

    await expect(
      retryWithBackoff(fn, makeOptions({ retryablePredicate: () => false }))
    ).rejects.toThrow('validation error');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should_not_retry_when_maxRetries_is_zero', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('fail'));

    await expect(
      retryWithBackoff(fn, makeOptions({ maxRetries: 0 }))
    ).rejects.toThrow('fail');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('retryWithBackoff — fake timers', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should_retry_and_return_value_when_fn_succeeds_after_failures', async () => {
    const fn = jest
      .fn()
      .mockRejectedValueOnce(new Error('transient'))
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValueOnce('recovered');

    const promise = retryWithBackoff(fn, makeOptions());
    await jest.advanceTimersByTimeAsync(1000);
    const result = await promise;

    expect(result).toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('should_apply_exponential_backoff_with_jitter', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.1);
    const fn = jest
      .fn()
      .mockRejectedValueOnce(new Error('fail 1'))
      .mockRejectedValueOnce(new Error('fail 2'))
      .mockResolvedValueOnce('ok');

    const options = makeOptions({
      maxRetries: 3,
      baseDelayMs: 100,
      maxDelayMs: 5000,
    });
    const promise = retryWithBackoff(fn, options);
    await jest.advanceTimersByTimeAsync(10000);
    await promise;

    expect(fn).toHaveBeenCalledTimes(3);
    jest.spyOn(Math, 'random').mockRestore();
  });

  it('should_clamp_delay_at_maxDelayMs', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);

    const fn = jest
      .fn()
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValueOnce('ok');

    const options = makeOptions({
      maxRetries: 3,
      baseDelayMs: 2000,
      maxDelayMs: 100,
    });
    const promise = retryWithBackoff(fn, options);
    await jest.advanceTimersByTimeAsync(500);
    await promise;

    expect(fn).toHaveBeenCalledTimes(2);
    jest.spyOn(Math, 'random').mockRestore();
  });
});
