import {
  LLMAllProvidersFailedError,
  LLMBaseError,
  LLMPermanentError,
  LLMProviderKeysExhaustedError,
  LLMProviderValidationError,
  LLMRateLimiterTimeoutError,
  LLMRateLimitError,
  LLMServiceUnavailableError,
  LLMTimeoutError,
} from '../../llm/errors/llm.errors';
import { INTEGRATION_AI_CONFIG } from '../config/integration-ai.config';

/**
 * Synthesis runs large, back-to-back LLM calls. The adapter already retries
 * per-key and failovers across providers; when it still throws (e.g.
 * LLMAllProvidersFailedError while keys are cooling), sibling components may
 * succeed seconds later. This layer waits and retries before synthesis commits
 * to empty stubs or fallback scores.
 */
export interface SynthesisLlmRetryConfig {
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

export type SynthesisLlmComponent =
  | 'holistic_analysis'
  | 'executive_summary'
  | 'next_steps'
  | 'benchmark_scores';

export interface SynthesisLlmRetryCallbacks {
  onRetry?: (context: {
    component: SynthesisLlmComponent;
    attempt: number;
    delayMs: number;
    error: unknown;
  }) => void;
}

function parseEnvPositiveInt(envName: string, fallback: number): number {
  const raw = process.env[envName];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

export function getSynthesisLlmRetryConfig(): SynthesisLlmRetryConfig {
  return {
    maxRetries: parseEnvPositiveInt(
      'SYNTHESIS_LLM_MAX_RETRIES',
      INTEGRATION_AI_CONFIG.SYNTHESIS_LLM_MAX_RETRIES
    ),
    baseDelayMs: parseEnvPositiveInt(
      'SYNTHESIS_LLM_RETRY_BASE_DELAY_MS',
      INTEGRATION_AI_CONFIG.SYNTHESIS_LLM_RETRY_BASE_DELAY_MS
    ),
    maxDelayMs: parseEnvPositiveInt(
      'SYNTHESIS_LLM_RETRY_MAX_DELAY_MS',
      INTEGRATION_AI_CONFIG.SYNTHESIS_LLM_RETRY_MAX_DELAY_MS
    ),
  };
}

export function isTransientLlmCapacityFailure(error: unknown): boolean {
  if (error instanceof LLMPermanentError) {
    return false;
  }
  if (error instanceof LLMProviderValidationError) {
    return false;
  }
  if (
    error instanceof LLMAllProvidersFailedError ||
    error instanceof LLMProviderKeysExhaustedError ||
    error instanceof LLMRateLimitError ||
    error instanceof LLMTimeoutError ||
    error instanceof LLMServiceUnavailableError ||
    error instanceof LLMRateLimiterTimeoutError
  ) {
    return true;
  }
  if (error instanceof LLMBaseError) {
    return false;
  }
  if (!(error instanceof Error)) {
    return false;
  }

  const name = error.name.toLowerCase();
  const message = error.message.toLowerCase();

  if (
    name === 'llmratelimiterror' ||
    name === 'llmtimeouterror' ||
    name === 'llmserviceunavailableerror' ||
    name === 'llmallprovidersfailederror' ||
    name === 'llmproviderkeysexhaustederror'
  ) {
    return true;
  }

  return (
    message.includes('all llm providers failed') ||
    message.includes('rate limit') ||
    message.includes('timeout') ||
    message.includes('timed out') ||
    message.includes('service unavailable') ||
    message.includes('econn') ||
    message.includes('enotfound') ||
    message.includes('fetch failed') ||
    message.includes('are exhausted')
  );
}

export function resolveTransientRetryDelayMs(
  error: unknown,
  attempt: number,
  config: SynthesisLlmRetryConfig
): number {
  const exponentialDelay = config.baseDelayMs * 2 ** Math.max(0, attempt - 1);
  let retryAfterMs = 0;
  if (
    error instanceof LLMRateLimitError ||
    error instanceof LLMProviderKeysExhaustedError
  ) {
    if (typeof error.retryAfter === 'number' && error.retryAfter > 0) {
      retryAfterMs = error.retryAfter * 1000;
    }
  }
  return Math.min(config.maxDelayMs, Math.max(exponentialDelay, retryAfterMs));
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function callWithTransientLlmRetry<T>(
  options: {
    operation: () => Promise<T>;
    config?: SynthesisLlmRetryConfig;
    component: SynthesisLlmComponent;
  } & SynthesisLlmRetryCallbacks
): Promise<T> {
  const config = options.config ?? getSynthesisLlmRetryConfig();
  let lastError: unknown;

  for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
    try {
      return await options.operation();
    } catch (error) {
      lastError = error;
      const canRetry =
        isTransientLlmCapacityFailure(error) && attempt < config.maxRetries;
      if (!canRetry) {
        throw error;
      }

      const delayMs = resolveTransientRetryDelayMs(error, attempt, config);
      options.onRetry?.({
        component: options.component,
        attempt: attempt + 1,
        delayMs,
        error,
      });
      await sleep(delayMs);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(String(lastError ?? 'Synthesis LLM retry exhausted'));
}
