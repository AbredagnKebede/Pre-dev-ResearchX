import { Logger } from '@nestjs/common';

type CircuitState = 'closed' | 'open' | 'half_open';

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
 * Per-provider circuit breaker for LLM failover.
 *
 * States:
 *   closed    → normal operation, requests pass through
 *   open      → provider unhealthy, skip all requests during cooldown
 *   half_open → cooldown expired, allow ONE probe request to test recovery
 *
 * Transition rules:
 *   closed    → open       when consecutiveFailures >= threshold
 *   open      → half_open  when cooldown period expires
 *   half_open → closed     on probe success
 *   half_open → open       on probe failure (reset cooldown)
 */
export class ProviderCircuitBreaker {
  private readonly logger = new Logger(ProviderCircuitBreaker.name);
  private readonly circuits = new Map<string, ProviderCircuit>();
  private readonly failureThreshold: number;
  private readonly recoveryTimeoutMs: number;

  constructor(options?: CircuitBreakerOptions) {
    this.failureThreshold = options?.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD;
    this.recoveryTimeoutMs = options?.recoveryTimeoutMs ?? DEFAULT_RECOVERY_TIMEOUT_MS;
  }

  /**
   * Check if a provider is available for requests.
   * Returns false only when the circuit is open and cooldown hasn't expired.
   */
  isAvailable(provider: string): boolean {
    const circuit = this.circuits.get(provider);
    if (!circuit || circuit.state === 'closed') return true;

    if (circuit.state === 'open') {
      const elapsed = Date.now() - circuit.lastFailureTime;
      if (elapsed >= this.recoveryTimeoutMs) {
        circuit.state = 'half_open';
        circuit.lastStateChange = Date.now();
        this.logger.log(
          `Circuit for ${provider}: open → half_open (allowing probe after ${Math.round(elapsed / 1000)}s cooldown)`,
        );
        return true;
      }
      return false;
    }

    // half_open: allow the probe request through
    return true;
  }

  recordSuccess(provider: string): void {
    const circuit = this.circuits.get(provider);
    if (!circuit) return;

    const previousState = circuit.state;
    circuit.state = 'closed';
    circuit.consecutiveFailures = 0;
    circuit.lastStateChange = Date.now();

    if (previousState !== 'closed') {
      this.logger.log(`Circuit for ${provider}: ${previousState} → closed (recovered)`);
    }
  }

  recordFailure(provider: string): void {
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
      // Probe failed — reopen with full cooldown
      circuit.state = 'open';
      circuit.lastStateChange = Date.now();
      this.logger.warn(
        `Circuit for ${provider}: half_open → open (probe failed, resetting cooldown)`,
      );
    } else if (
      circuit.state === 'closed' &&
      circuit.consecutiveFailures >= this.failureThreshold
    ) {
      circuit.state = 'open';
      circuit.lastStateChange = Date.now();
      this.logger.warn(
        `Circuit for ${provider}: closed → open (${circuit.consecutiveFailures} consecutive failures)`,
      );
    }
  }

  getState(provider: string): CircuitState {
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
