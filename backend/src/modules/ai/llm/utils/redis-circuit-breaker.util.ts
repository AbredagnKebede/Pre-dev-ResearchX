import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { CircuitState, ICircuitBreaker } from './circuit-breaker.interface';

interface RedisCircuitBreakerOptions {
  failureThreshold?: number;
  recoveryTimeoutMs?: number;
  probeTtlSeconds?: number;
  /**
   * Optional metrics sink. Kept untyped so this util has no transitive
   * dependency on the workers/shared metrics collector — backend tests can
   * pass a stub, the worker container injects the real collector.
   */
  metrics?: {
    increment: (
      name: string,
      labels?: Record<string, string | number | boolean | undefined>,
      value?: number
    ) => void;
    setGauge?: (
      name: string,
      value: number,
      labels?: Record<string, string | number | boolean | undefined>
    ) => void;
  };
}

const DEFAULT_FAILURE_THRESHOLD = 3;
const DEFAULT_RECOVERY_TIMEOUT_MS = 60_000;
const DEFAULT_PROBE_TTL_SECONDS = 10;

const KEY_PREFIX = 'llm:cb';

// -----------------------------------------------------------------------------
// Lua scripts
// -----------------------------------------------------------------------------
// All scripts are atomic in Redis; this is the one guarantee the cross-process
// probe coordination relies on. Multi-step transitions (read state, then SET
// NX, then maybe SET state) MUST live inside one script — otherwise two pods
// could both think they are the probe holder.
//
// KEYS layout (same for all scripts):
//   KEYS[1] = state       string: closed | open | half_open
//   KEYS[2] = failures    integer counter
//   KEYS[3] = opened_at   unix ms timestamp marking last open transition
//   KEYS[4] = probe       SET-NX lock for the half_open probe holder
// -----------------------------------------------------------------------------

const LUA_IS_AVAILABLE = `
local state = redis.call('GET', KEYS[1])
local cooldownMs = tonumber(ARGV[1])
local probeTtlSec = tonumber(ARGV[2])

if not state or state == 'closed' then
  return {1, 'closed'}
end

if state == 'open' then
  local openedAt = redis.call('GET', KEYS[3])
  if openedAt then
    return {0, 'open'}
  end
  local got = redis.call('SET', KEYS[4], '1', 'NX', 'EX', probeTtlSec)
  if got then
    redis.call('SET', KEYS[1], 'half_open', 'PX', cooldownMs * 10)
    return {1, 'half_open_probe'}
  end
  return {0, 'open'}
end

-- state == 'half_open'
local got = redis.call('SET', KEYS[4], '1', 'NX', 'EX', probeTtlSec)
if got then
  return {1, 'half_open_probe'}
end
return {0, 'half_open'}
`;

const LUA_RECORD_SUCCESS = `
local cooldownMs = tonumber(ARGV[1])
local prev = redis.call('GET', KEYS[1])
redis.call('DEL', KEYS[2])
redis.call('DEL', KEYS[3])
redis.call('DEL', KEYS[4])
redis.call('SET', KEYS[1], 'closed', 'PX', cooldownMs * 10)
return prev or 'closed'
`;

const LUA_RECORD_FAILURE = `
local threshold = tonumber(ARGV[1])
local cooldownMs = tonumber(ARGV[2])
local state = redis.call('GET', KEYS[1])
local failures = redis.call('INCR', KEYS[2])
redis.call('PEXPIRE', KEYS[2], cooldownMs * 10)

if state == 'half_open' then
  redis.call('SET', KEYS[1], 'open', 'PX', cooldownMs * 10)
  local nowMs = tonumber(redis.call('TIME')[1]) * 1000
  redis.call('SET', KEYS[3], tostring(nowMs), 'PX', cooldownMs)
  redis.call('DEL', KEYS[4])
  return 'reopened'
end

if (state == false or state == nil or state == 'closed') and failures >= threshold then
  redis.call('SET', KEYS[1], 'open', 'PX', cooldownMs * 10)
  local nowMs = tonumber(redis.call('TIME')[1]) * 1000
  redis.call('SET', KEYS[3], tostring(nowMs), 'PX', cooldownMs)
  return 'opened'
end

return state or 'closed'
`;

/**
 * Redis-backed circuit breaker. State lives in Redis so all worker processes
 * (and the backend) see the same view: a Gemini outage observed by worker A
 * opens the breaker that worker B and the backend then honour without first
 * having to repeat A's failures.
 *
 * Half-open probe protocol:
 *   1. cooldown expires (opened_at TTL elapses, but state key still says 'open').
 *   2. Next isAvailable() caller atomically `SET probe NX EX 10`. The winner
 *      becomes the probe; everyone else sees `available=false`.
 *   3. Probe issues exactly one real LLM call.
 *      Success → recordSuccess closes the circuit fleet-wide.
 *      Failure → recordFailure re-opens with a fresh cooldown.
 *
 * Failure-mode contract:
 *   Redis errors NEVER block the LLM call path. On any Redis error this
 *   breaker logs a warning, increments `llm_circuit_redis_error_total`, and
 *   fails open (`isAvailable=true`, `recordSuccess/recordFailure=no-op`).
 *   We prefer "miss the circuit-open signal" over "every LLM call hangs
 *   because Redis is misbehaving."
 */
export class RedisBackedCircuitBreaker implements ICircuitBreaker {
  private readonly logger = new Logger(RedisBackedCircuitBreaker.name);
  private readonly failureThreshold: number;
  private readonly recoveryTimeoutMs: number;
  private readonly probeTtlSeconds: number;
  private readonly metrics?: RedisCircuitBreakerOptions['metrics'];

  constructor(
    private readonly redis: Redis,
    options?: RedisCircuitBreakerOptions
  ) {
    this.failureThreshold =
      options?.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD;
    this.recoveryTimeoutMs =
      options?.recoveryTimeoutMs ?? DEFAULT_RECOVERY_TIMEOUT_MS;
    this.probeTtlSeconds =
      options?.probeTtlSeconds ?? DEFAULT_PROBE_TTL_SECONDS;
    this.metrics = options?.metrics;
  }

  async isAvailable(provider: string): Promise<boolean> {
    const keys = this.keysFor(provider);
    try {
      const result = (await this.redis.eval(
        LUA_IS_AVAILABLE,
        4,
        keys.state,
        keys.failures,
        keys.openedAt,
        keys.probe,
        String(this.recoveryTimeoutMs),
        String(this.probeTtlSeconds)
      )) as [number, string];

      const [available, state] = result;
      if (state === 'half_open_probe') {
        this.metrics?.increment?.('llm_circuit_probe_attempted_total', {
          provider,
        });
        this.logger.log(
          `Circuit for ${provider}: probe acquired by this process`
        );
      }
      this.metrics?.setGauge?.('llm_circuit_state', available === 1 ? 1 : 0, {
        provider,
        state,
      });
      return available === 1;
    } catch (error) {
      this.handleRedisError(provider, 'isAvailable', error);
      return true;
    }
  }

  async recordSuccess(provider: string): Promise<void> {
    const keys = this.keysFor(provider);
    try {
      const prev = (await this.redis.eval(
        LUA_RECORD_SUCCESS,
        4,
        keys.state,
        keys.failures,
        keys.openedAt,
        keys.probe,
        String(this.recoveryTimeoutMs)
      )) as string;

      if (prev === 'half_open') {
        this.metrics?.increment?.('llm_circuit_probe_succeeded_total', {
          provider,
        });
      }
      if (prev !== 'closed') {
        this.metrics?.increment?.('llm_circuit_transition_total', {
          provider,
          to: 'closed',
        });
        this.logger.log(
          `Circuit for ${provider}: ${prev} → closed (recovered)`
        );
      }
    } catch (error) {
      this.handleRedisError(provider, 'recordSuccess', error);
    }
  }

  async recordFailure(provider: string): Promise<void> {
    const keys = this.keysFor(provider);
    try {
      const transition = (await this.redis.eval(
        LUA_RECORD_FAILURE,
        4,
        keys.state,
        keys.failures,
        keys.openedAt,
        keys.probe,
        String(this.failureThreshold),
        String(this.recoveryTimeoutMs)
      )) as string;

      if (transition === 'opened') {
        this.metrics?.increment?.('llm_circuit_transition_total', {
          provider,
          to: 'open',
        });
        this.logger.warn(
          `Circuit for ${provider}: closed → open (threshold reached)`
        );
      } else if (transition === 'reopened') {
        this.metrics?.increment?.('llm_circuit_transition_total', {
          provider,
          to: 'open',
        });
        this.logger.warn(
          `Circuit for ${provider}: half_open → open (probe failed)`
        );
      }
    } catch (error) {
      this.handleRedisError(provider, 'recordFailure', error);
    }
  }

  async getState(provider: string): Promise<CircuitState> {
    try {
      const value = await this.redis.get(this.keysFor(provider).state);
      if (value === 'open' || value === 'half_open' || value === 'closed')
        return value;
      return 'closed';
    } catch (error) {
      this.handleRedisError(provider, 'getState', error);
      return 'closed';
    }
  }

  private keysFor(provider: string): {
    state: string;
    failures: string;
    openedAt: string;
    probe: string;
  } {
    const base = `${KEY_PREFIX}:${provider}`;
    return {
      state: `${base}:state`,
      failures: `${base}:failures`,
      openedAt: `${base}:opened_at`,
      probe: `${base}:probe`,
    };
  }

  private handleRedisError(provider: string, op: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.metrics?.increment?.('llm_circuit_redis_error_total', {
      provider,
      op,
    });
    this.logger.warn(
      `RedisBackedCircuitBreaker.${op} failed for ${provider}; failing open. ${message}`
    );
  }
}
