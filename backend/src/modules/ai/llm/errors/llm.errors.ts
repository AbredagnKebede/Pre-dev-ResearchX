// ---------------------------------------------------------------------------
// Base — carries retryability contract so callers use instanceof, not string
// ---------------------------------------------------------------------------

export abstract class LLMBaseError extends Error {
  /** True → BullMQ / outer retry loop should retry this task attempt */
  abstract readonly retryable: boolean;

  constructor(message: string) {
    super(message);
    Error.captureStackTrace(this, this.constructor);
  }
}

// ---------------------------------------------------------------------------
// Provider errors — transient infrastructure issues
// ---------------------------------------------------------------------------

export class LLMProviderError extends LLMBaseError {
  /** Infrastructure / transient provider errors are retryable by default */
  override readonly retryable: boolean = true;

  constructor(
    message: string,
    public readonly provider: string,
    public readonly statusCode?: number,
    public readonly originalError?: Error
  ) {
    super(message);
    this.name = 'LLMProviderError';
  }
}

export class LLMTimeoutError extends LLMProviderError {
  override readonly retryable = true;

  constructor(provider: string, timeoutMs: number, originalError?: Error) {
    super(
      `Request to ${provider} timed out after ${timeoutMs}ms`,
      provider,
      undefined,
      originalError
    );
    this.name = 'LLMTimeoutError';
  }
}

export class LLMRateLimitError extends LLMProviderError {
  // Typed as `boolean` (rather than the literal `true`) so subclasses like
  // `LLMProviderKeysExhaustedError` can legitimately override to `false` —
  // a downstream-handled exhaustion is not retryable at the adapter layer.
  override readonly retryable: boolean = true;
  retryAfter?: number;

  constructor(provider: string, retryAfter?: number, originalError?: Error) {
    super(
      `Rate limit exceeded for ${provider}${retryAfter ? `. Retry after ${retryAfter}s` : ''}`,
      provider,
      429,
      originalError
    );
    this.name = 'LLMRateLimitError';
    this.retryAfter = retryAfter;
  }
}

export class LLMRateLimiterTimeoutError extends LLMProviderError {
  override readonly retryable = true;

  constructor(provider: string, message: string, originalError?: Error) {
    super(message, provider, undefined, originalError);
    this.name = 'LLMRateLimiterTimeoutError';
  }
}

/**
 * Snapshot shape carried by `LLMProviderKeysExhaustedError`. Defined here
 * rather than re-imported from `keypool/key-pool.types` to keep the error
 * module dependency-free; the keypool module owns the canonical `KeyPoolSnapshot`
 * type with identical fields.
 */
export interface LLMProviderKeyPoolSnapshot {
  readonly provider: string;
  readonly total: number;
  readonly available: number;
  readonly cooling: number;
  readonly long_cool: number;
  readonly revoked: number;
}

/**
 * Raised by `LLMKeyPoolService.withKey` when every key for the provider is in
 * a non-available state (cooling, long_cool, or revoked) and intra-provider
 * retry has been exhausted.
 *
 * Extends `LLMRateLimitError` deliberately: this makes `shouldFailover(err)`
 * return true via the existing `instanceof LLMRateLimitError` rule, routing
 * the failure through the LLMAdapter's provider-failover chain without any
 * adapter-side branch on the new class.
 *
 * The `retryAfter` carries the minimum cooldown across cooling/long_cool keys
 * so BullMQ's outer retry can backoff intelligently when the entire chain is
 * exhausted.
 */
export class LLMProviderKeysExhaustedError extends LLMRateLimitError {
  /**
   * Override the inherited `retryable = true` from `LLMRateLimitError`.
   *
   * `withKey` already performed intra-provider retry across every available
   * key before raising this error. The adapter's `retryWithBackoff` inner
   * loop would otherwise burn ~3 attempts × 2s exponential backoff against
   * the same exhausted pool — pure latency cost, zero chance of success.
   *
   * Failover is still triggered because `shouldFailover` matches on
   * `instanceof LLMRateLimitError` (which this class still satisfies via
   * inheritance) without inspecting `retryable`.
   */
  override readonly retryable = false;

  constructor(
    provider: string,
    public readonly snapshot: LLMProviderKeyPoolSnapshot,
    retryAfterSec?: number
  ) {
    super(provider, retryAfterSec);
    this.name = 'LLMProviderKeysExhaustedError';
    this.message =
      `All ${snapshot.total} keys for ${provider} are exhausted ` +
      `(available=${snapshot.available} cooling=${snapshot.cooling} ` +
      `long_cool=${snapshot.long_cool} revoked=${snapshot.revoked})`;
  }
}

export class LLMServiceUnavailableError extends LLMProviderError {
  override readonly retryable = true;

  constructor(provider: string, originalError?: Error) {
    super(`Service unavailable for ${provider}`, provider, 503, originalError);
    this.name = 'LLMServiceUnavailableError';
  }
}

export class LLMResourceLimitError extends LLMProviderError {
  constructor(
    provider: string,
    public readonly limitType: 'size' | 'tokens' | 'credits' | 'quota',
    public override readonly statusCode: number,
    originalError?: Error
  ) {
    const limitTypeMessages = {
      size: 'Request too large',
      tokens: 'Token limit exceeded',
      credits: 'Insufficient credits',
      quota: 'Quota exceeded',
    };

    super(
      `${limitTypeMessages[limitType]} for ${provider}`,
      provider,
      statusCode,
      originalError
    );
    this.name = 'LLMResourceLimitError';
  }
}

/**
 * HTTP-level validation errors from the provider (e.g. 400, 422 malformed request).
 * These are NOT retryable — the request itself is broken, not the infrastructure.
 */
export class LLMProviderValidationError extends LLMProviderError {
  override readonly retryable = false;

  constructor(
    provider: string,
    message: string,
    statusCode: number,
    originalError?: Error
  ) {
    super(
      `Validation error for ${provider}: ${message}`,
      provider,
      statusCode,
      originalError
    );
    this.name = 'LLMProviderValidationError';
  }
}

/**
 * @deprecated Use LLMProviderValidationError for HTTP 4xx provider errors.
 * Kept for backward compatibility with existing catch sites.
 */
export const LLMValidationError = LLMProviderValidationError;

// ---------------------------------------------------------------------------
// All-providers-failed — treated as TRANSIENT: all inner errors were transient
// infrastructure failures (timeouts, 429s, 503s), so a fresh BullMQ attempt
// after backoff has a real chance of succeeding with a recovered provider.
// ---------------------------------------------------------------------------

export class LLMAllProvidersFailedError extends LLMBaseError {
  /** Retryable — at least one provider may recover after BullMQ backoff */
  override readonly retryable = true;

  constructor(
    public readonly errors: Array<{ provider: string; error: Error }>
  ) {
    super(
      `All LLM providers failed. Errors: ${errors.map(e => `${e.provider}: ${e.error.message}`).join('; ')}`
    );
    this.name = 'LLMAllProvidersFailedError';
  }
}

// ---------------------------------------------------------------------------
// Output validation errors — model produced unparseable / invalid output.
// These ARE retryable: a fresh BullMQ attempt gives the model another chance
// to produce correct output (different sampling, provider failover).
// ---------------------------------------------------------------------------

export class LLMOutputValidationError extends LLMBaseError {
  override readonly retryable = true;

  constructor(
    message: string,
    public readonly attemptsMade?: number
  ) {
    super(message);
    this.name = 'LLMOutputValidationError';
  }
}

/**
 * Strict-Zod schema failure raised under Stage 9c (RESILIENCE_V1_ZOD_STAGE_3).
 * Carries the structured Zod issue list so observability can correlate the
 * failure to a specific schema field rather than a free-text message.
 *
 * Retryable on purpose: a fresh BullMQ attempt may sample a valid output.
 * The MAX_TASK_ATTEMPTS cap from Step 3 prevents poison-task loops.
 */
export class LLMSchemaValidationError extends LLMOutputValidationError {
  constructor(
    message: string,
    public readonly issues: string,
    public readonly agentId?: string,
    attemptsMade?: number
  ) {
    super(message, attemptsMade);
    this.name = 'LLMSchemaValidationError';
  }
}

// ---------------------------------------------------------------------------
// Permanent errors — wrong API key, banned content, etc.
// Do NOT retry; immediate failure is the correct behavior.
// ---------------------------------------------------------------------------

export class LLMPermanentError extends LLMBaseError {
  override readonly retryable = false;

  constructor(
    message: string,
    public readonly provider?: string
  ) {
    super(message);
    this.name = 'LLMPermanentError';
  }
}

/**
 * Per-project execution budget exhausted (Step 10).
 *
 * Permanent because retrying would just re-trip the cap. Reconciler MUST NOT
 * recover this case — the project is over-budget by design and surfacing
 * `failed_sub_cause = budget_exceeded` is the correct user-facing outcome.
 */
export class LLMBudgetExceededError extends LLMPermanentError {
  constructor(
    public readonly projectId: string,
    public readonly limitName: 'llm_calls' | 'tokens',
    public readonly limit: number,
    public readonly observed: number
  ) {
    super(
      `Project ${projectId} exceeded ${limitName} budget: ${observed} > ${limit}`
    );
    this.name = 'LLMBudgetExceededError';
  }
}

// ---------------------------------------------------------------------------
// Retryability helpers — use instanceof, NOT string matching
// ---------------------------------------------------------------------------

/**
 * Determine if an error should be retried at the BullMQ task level.
 *
 * Precedence:
 *   1. LLMBaseError subclasses carry an explicit `.retryable` flag — use it.
 *   2. Unknown errors → not retryable (safe default).
 */
export function isRetryableError(error: Error): boolean {
  if (error instanceof LLMBaseError) {
    return error.retryable;
  }
  // Legacy: LLMProviderError instances not yet migrated to the base hierarchy
  if (error instanceof LLMProviderError) {
    if (error instanceof LLMProviderValidationError) return false;
    if (error.statusCode && error.statusCode >= 500) return true;
    if (error.statusCode === 429) return true;
    return true; // LLMProviderError default: transient
  }
  return false;
}

export function shouldFailover(error: Error): boolean {
  if (error instanceof LLMResourceLimitError) return true;
  if (error instanceof LLMRateLimitError) return true;
  if (error instanceof LLMRateLimiterTimeoutError) return true;
  if (error instanceof LLMTimeoutError) return true;
  if (error instanceof LLMServiceUnavailableError) return true;

  // HTTP-level provider validation errors: failover on auth/resource/timeout codes only
  if (error instanceof LLMProviderValidationError) {
    const s = error.statusCode;
    if (!s) return false;
    // Auth errors → try other provider
    if (s === 401 || s === 403) return true;
    if (s === 404 || s === 408) return true;
    // Resource limit codes → try other provider
    if (s === 413 || s === 402 || s === 409) return true;
    // True validation errors (400, 422, etc.) → request is malformed, no point failover
    return false;
  }

  // Generic provider errors
  if (error instanceof LLMProviderError && error.statusCode) {
    if (error.statusCode >= 500) return true;
    if (error.statusCode === 429) return true;
    if (error.statusCode === 404 || error.statusCode === 408) return true;
    if (
      error.statusCode === 413 ||
      error.statusCode === 402 ||
      error.statusCode === 409
    )
      return true;
    if (error.statusCode === 504) return true;
  }

  return false;
}

/**
 * Loose shape of the errors thrown by the provider SDKs (OpenAI, Anthropic,
 * Gemini, etc.). The SDKs type their thrown errors as `unknown`/`any`; this is
 * the subset the provider `handleError` methods inspect to classify them.
 */
export interface ProviderErrorLike {
  code?: string;
  name?: string;
  message?: string;
  /** HTTP status as exposed by SDK errors. */
  status?: number;
  /** HTTP status as carried by this module's own `LLMProviderError` subclasses. */
  statusCode?: number;
  response?: {
    headers?: Record<string, string | undefined>;
  };
}

/**
 * Narrow an unknown thrown value to the inspectable provider-error shape
 * without using `any`. Never throws — a non-object becomes an empty shape.
 */
export function toProviderError(error: unknown): ProviderErrorLike {
  if (error && typeof error === 'object') {
    return error as ProviderErrorLike;
  }
  return {};
}
