import { Logger } from '@nestjs/common';
import { CircuitState, ICircuitBreaker } from './circuit-breaker.interface';

interface ProviderCircuit {
  state: CircuitState;
  consecutiveFailures: number;
  lastFailureTime: number;
  lastStateChange: number;
}

interface CircuitBreakerOptions {
  failureThreshold?: number;
  recoveryTimeoutMs?: number;
}

const DEFAULT_FAILURE_THRESHOLD = 3;
const DEFAULT_RECOVERY_TIMEOUT_MS = 60_000;

/**
 * Per-process circuit breaker — used by the backend DI container and as the
 * default fallback when `RESILIENCE_V1_SHARED_SERVICES` is OFF.
 *
 * State semantics are identical to RedisBackedCircuitBreaker, but the state
 * lives in this Node process only. With multiple processes (workers, API
 * pods) breaker drift is unavoidable; that is the C3/C4 Component Review
 * finding which `RedisBackedCircuitBreaker` closes.
 *
 * Transition rules:
 *   closed    → open       when consecutiveFailures >= threshold
 *   open      → half_open  when cooldown period expires
 *   half_open → closed     on probe success
 *   half_open → open       on probe failure (cooldown reset)
 */
export class ProviderCircuitBreaker implements ICircuitBreaker {
  private readonly logger = new Logger(ProviderCircuitBreaker.name);
  private readonly circuits = new Map<string, ProviderCircuit>();
  private readonly failureThreshold: number;
  private readonly recoveryTimeoutMs: number;

  constructor(options?: CircuitBreakerOptions) {
    this.failureThreshold =
      options?.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD;
    this.recoveryTimeoutMs =
      options?.recoveryTimeoutMs ?? DEFAULT_RECOVERY_TIMEOUT_MS;
  }

  /**
   * Returns true unless the circuit is open and cooldown has not elapsed.
   * Side effect: transitions open → half_open in-place once cooldown expires
   * so the next caller becomes the probe.
   */
  async isAvailable(provider: string): Promise<boolean> {
    const circuit = this.circuits.get(provider);
    if (!circuit || circuit.state === 'closed') return true;

    if (circuit.state === 'open') {
      const elapsed = Date.now() - circuit.lastFailureTime;
      if (elapsed >= this.recoveryTimeoutMs) {
        circuit.state = 'half_open';
        circuit.lastStateChange = Date.now();
        this.logger.log(
          `Circuit for ${provider}: open → half_open (allowing probe after ${Math.round(elapsed / 1000)}s cooldown)`
        );
        return true;
      }
      return false;
    }

    // half_open: in-process there is no cross-caller lock, so all concurrent
    // callers are allowed through; the first failure flips back to open. This
    // is acceptable for the in-process variant because contention here is
    // single-digit; cross-process probe coordination is the Redis variant's job.
    return true;
  }

  async recordSuccess(provider: string): Promise<void> {
    const circuit = this.circuits.get(provider);
    if (!circuit) return;

    const previousState = circuit.state;
    circuit.state = 'closed';
    circuit.consecutiveFailures = 0;
    circuit.lastStateChange = Date.now();

    if (previousState !== 'closed') {
      this.logger.log(
        `Circuit for ${provider}: ${previousState} → closed (recovered)`
      );
    }
  }

  async recordFailure(provider: string): Promise<void> {
    let circuit = this.circuits.get(provider);
    if (!circuit) {
      circuit = {
        state: 'closed',
        consecutiveFailures: 0,
        lastFailureTime: 0,
        lastStateChange: Date.now(),
      };
      this.circuits.set(provider, circuit);
    }

    circuit.consecutiveFailures++;
    circuit.lastFailureTime = Date.now();

    if (circuit.state === 'half_open') {
      circuit.state = 'open';
      circuit.lastStateChange = Date.now();
      this.logger.warn(
        `Circuit for ${provider}: half_open → open (probe failed, resetting cooldown)`
      );
    } else if (
      circuit.state === 'closed' &&
      circuit.consecutiveFailures >= this.failureThreshold
    ) {
      circuit.state = 'open';
      circuit.lastStateChange = Date.now();
      this.logger.warn(
        `Circuit for ${provider}: closed → open (${circuit.consecutiveFailures} consecutive failures)`
      );
    }
  }

  async getState(provider: string): Promise<CircuitState> {
    return this.circuits.get(provider)?.state ?? 'closed';
  }

  getStats(): Record<string, { state: CircuitState; failures: number }> {
    const stats: Record<string, { state: CircuitState; failures: number }> = {};
    for (const [provider, circuit] of this.circuits) {
      stats[provider] = {
        state: circuit.state,
        failures: circuit.consecutiveFailures,
      };
    }
    return stats;
  }
}

export type { CircuitState, ICircuitBreaker };
