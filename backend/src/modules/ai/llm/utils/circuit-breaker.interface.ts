/**
 * Circuit breaker interface for LLM provider failover.
 *
 * Two implementations exist:
 *   - ProviderCircuitBreaker        — in-process state, used by backend DI and as
 *                                      the default fallback when shared-services
 *                                      flag is OFF.
 *   - RedisBackedCircuitBreaker     — Redis-backed state, shared across every
 *                                      worker process so a single provider
 *                                      outage opens the breaker fleet-wide.
 *
 * Methods are async to keep both implementations interchangeable; the
 * in-memory variant resolves synchronously but exposes the same surface so
 * `LLMAdapterService` does not branch on which breaker is wired.
 */

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface ICircuitBreaker {
  /**
   * Returns true when the provider may be called. For half_open this returns
   * true for exactly one caller (the probe holder) and false for the rest;
   * implementations MUST use an atomic primitive (Redis SET NX, in-process
   * mutation under a lock) to enforce that contract.
   */
  isAvailable(provider: string): Promise<boolean>;

  /**
   * Records a successful call. Closes the breaker and resets the failure
   * counter for the provider.
   */
  recordSuccess(provider: string): Promise<void>;

  /**
   * Records a failed call. Increments the failure counter and opens the
   * breaker if the configured threshold is reached, OR re-opens immediately
   * if the call was the half_open probe.
   */
  recordFailure(provider: string): Promise<void>;

  /**
   * Current state for observability. Implementations should not block on
   * external I/O if it is slow; staleness here is acceptable.
   */
  getState(provider: string): Promise<CircuitState>;
}
