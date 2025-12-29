import { RetryOptions } from '../types/llm.types';

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  let lastError: Error | undefined;
  let delay = options.baseDelayMs;

  for (let attempt = 0; attempt <= options.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      if (!options.retryablePredicate(lastError)) {
        throw lastError;
      }

      if (attempt < options.maxRetries) {
        const jitter = Math.random() * 0.3 * delay;
        const delayWithJitter = Math.min(delay + jitter, options.maxDelayMs);
        await sleep(delayWithJitter);
        delay *= 2;
      }
    }
  }

  throw lastError!;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

