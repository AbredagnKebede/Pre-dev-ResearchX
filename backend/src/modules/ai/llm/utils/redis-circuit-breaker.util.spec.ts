/**
 * Unit tests for RedisBackedCircuitBreaker.
 *
 * Tests cover the Step 8 (`§7.7.a/b/c`) test-matrix scenarios using an
 * in-memory fake of `Redis.eval` that simulates the Lua script outcomes.
 * The fake is intentionally narrow: each test injects the eval return value
 * it wants the script to produce, so we can prove the breaker's TypeScript
 * code path (metric emission, transition logging, fail-open on Redis error)
 * without requiring a real Redis or a Lua interpreter.
 *
 * The Lua scripts themselves are exercised by the integration test in
 * `redis-circuit-breaker.integration.spec.ts` (skipped unless REDIS_URL is
 * set), which proves cross-process visibility — the §7.7 contract.
 */

import type { Redis } from 'ioredis';

import { RedisBackedCircuitBreaker } from './redis-circuit-breaker.util';

type EvalArgs = unknown[];
type EvalImpl = (...args: EvalArgs) => Promise<unknown>;

interface FakeRedis {
  eval: jest.Mock<Promise<unknown>, EvalArgs>;
  get: jest.Mock<Promise<string | null>, [string]>;
}

function makeFakeRedis(evalImpl?: EvalImpl): FakeRedis {
  return {
    eval: jest.fn(evalImpl ?? (async () => [1, 'closed'])),
    get: jest.fn<Promise<string | null>, [string]>(async () => null),
  };
}

interface MetricCall {
  name: string;
  labels?: Record<string, string | number | boolean | undefined>;
  value?: number;
}

function makeMetricSink() {
  const calls: { increment: MetricCall[]; gauge: MetricCall[] } = {
    increment: [],
    gauge: [],
  };
  return {
    calls,
    sink: {
      increment: (
        name: string,
        labels?: Record<string, string | number | boolean | undefined>,
        value?: number
      ) => {
        calls.increment.push({ name, labels, value });
      },
      setGauge: (
        name: string,
        value: number,
        labels?: Record<string, string | number | boolean | undefined>
      ) => {
        calls.gauge.push({ name, value, labels });
      },
    },
  };
}

// =============================================================================
// 1. isAvailable() — cross-process Lua return contract
// =============================================================================

describe('RedisBackedCircuitBreaker.isAvailable', () => {
  test('returns true when Lua reports closed state', async () => {
    const redis = makeFakeRedis(async () => [1, 'closed']);
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis);

    const available = await cb.isAvailable('google');

    expect(available).toBe(true);
    expect(redis.eval).toHaveBeenCalledTimes(1);
  });

  test('returns false when Lua reports open + still in cooldown', async () => {
    const redis = makeFakeRedis(async () => [0, 'open']);
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis);

    const available = await cb.isAvailable('google');

    expect(available).toBe(false);
  });

  test('returns true and emits probe-attempted metric when this caller wins the half_open probe', async () => {
    const redis = makeFakeRedis(async () => [1, 'half_open_probe']);
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    const available = await cb.isAvailable('google');

    expect(available).toBe(true);
    expect(calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_circuit_probe_attempted_total',
        labels: { provider: 'google' },
      })
    );
  });

  test('returns false when Lua reports half_open but probe lock already taken', async () => {
    const redis = makeFakeRedis(async () => [0, 'half_open']);
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis);

    const available = await cb.isAvailable('google');

    expect(available).toBe(false);
  });

  test('passes the configured cooldownMs and probeTtlSec through to Lua', async () => {
    const redis = makeFakeRedis(async () => [1, 'closed']);
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      recoveryTimeoutMs: 90_000,
      probeTtlSeconds: 7,
    });

    await cb.isAvailable('groq');

    const evalArgs = redis.eval.mock.calls[0]!;
    // KEYS arity is 4; remaining ARGV start after KEYS[1..4]
    const argv = evalArgs.slice(6);
    expect(argv).toEqual(['90000', '7']);
  });

  test('fails OPEN (returns true) on Redis error so a flaky Redis cannot DOS LLM calls', async () => {
    const redis = makeFakeRedis(async () => {
      throw new Error('NOAUTH Authentication required');
    });
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    const available = await cb.isAvailable('google');

    expect(available).toBe(true);
    expect(calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_circuit_redis_error_total',
        labels: { provider: 'google', op: 'isAvailable' },
      })
    );
  });
});

// =============================================================================
// 2. recordSuccess() — closed transition + probe-success metric
// =============================================================================

describe('RedisBackedCircuitBreaker.recordSuccess', () => {
  test('emits probe-succeeded + transition-to-closed when prev state was half_open', async () => {
    const redis = makeFakeRedis(async () => 'half_open');
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    await cb.recordSuccess('google');

    expect(calls.increment).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'llm_circuit_probe_succeeded_total' }),
        expect.objectContaining({
          name: 'llm_circuit_transition_total',
          labels: { provider: 'google', to: 'closed' },
        }),
      ])
    );
  });

  test('emits transition-to-closed when prev state was open (no probe metric)', async () => {
    const redis = makeFakeRedis(async () => 'open');
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    await cb.recordSuccess('google');

    expect(calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_circuit_transition_total',
        labels: { provider: 'google', to: 'closed' },
      })
    );
    expect(calls.increment).not.toContainEqual(
      expect.objectContaining({ name: 'llm_circuit_probe_succeeded_total' })
    );
  });

  test('emits no transition metric when already closed (idempotent success)', async () => {
    const redis = makeFakeRedis(async () => 'closed');
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    await cb.recordSuccess('google');

    expect(calls.increment).toEqual([]);
  });

  test('swallows Redis errors and emits redis-error metric', async () => {
    const redis = makeFakeRedis(async () => {
      throw new Error('READONLY');
    });
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    await expect(cb.recordSuccess('google')).resolves.toBeUndefined();
    expect(calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_circuit_redis_error_total',
        labels: { provider: 'google', op: 'recordSuccess' },
      })
    );
  });
});

// =============================================================================
// 3. recordFailure() — open / reopened transitions
// =============================================================================

describe('RedisBackedCircuitBreaker.recordFailure', () => {
  test('emits transition-to-open when Lua reports threshold-trip', async () => {
    const redis = makeFakeRedis(async () => 'opened');
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    await cb.recordFailure('google');

    expect(calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_circuit_transition_total',
        labels: { provider: 'google', to: 'open' },
      })
    );
  });

  test('emits transition-to-open when Lua reports half_open probe failure (reopened)', async () => {
    const redis = makeFakeRedis(async () => 'reopened');
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    await cb.recordFailure('google');

    expect(calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_circuit_transition_total',
        labels: { provider: 'google', to: 'open' },
      })
    );
  });

  test('emits no transition metric when failures are sub-threshold', async () => {
    const redis = makeFakeRedis(async () => 'closed');
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    await cb.recordFailure('google');

    expect(calls.increment).toEqual([]);
  });

  test('passes failureThreshold + cooldownMs to Lua', async () => {
    const redis = makeFakeRedis(async () => 'closed');
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      failureThreshold: 7,
      recoveryTimeoutMs: 45_000,
    });

    await cb.recordFailure('groq');

    const argv = redis.eval.mock.calls[0]!.slice(6);
    expect(argv).toEqual(['7', '45000']);
  });
});

// =============================================================================
// 4. getState() — observability hatch
// =============================================================================

describe('RedisBackedCircuitBreaker.getState', () => {
  test.each(['closed', 'open', 'half_open'] as const)(
    'returns %s when Redis stores that state literal',
    async state => {
      const redis = makeFakeRedis();
      redis.get.mockResolvedValueOnce(state);
      const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis);

      expect(await cb.getState('google')).toBe(state);
    }
  );

  test('returns closed when Redis returns null', async () => {
    const redis = makeFakeRedis();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis);

    expect(await cb.getState('google')).toBe('closed');
  });

  test('returns closed and emits redis-error metric on Redis failure', async () => {
    const redis = makeFakeRedis();
    redis.get.mockRejectedValueOnce(new Error('LOADING'));
    const { sink, calls } = makeMetricSink();
    const cb = new RedisBackedCircuitBreaker(redis as unknown as Redis, {
      metrics: sink,
    });

    expect(await cb.getState('google')).toBe('closed');
    expect(calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_circuit_redis_error_total',
        labels: { provider: 'google', op: 'getState' },
      })
    );
  });
});

// =============================================================================
// 5. Cross-process probe contract (unit-level proof)
// =============================================================================

describe('RedisBackedCircuitBreaker — half-open probe coordination', () => {
  // Simulates §7.7.b: only one process across N issues the probe call.
  // We model two processes with two CB instances pointing at the same fake.
  // The fake's `eval` returns 'half_open_probe' for the first caller and
  // 'half_open' for every subsequent caller — exactly what the Lua script
  // does via SET probe NX EX.
  test('only the first caller sees available=true; the rest see false', async () => {
    let firstCallerSeen = false;
    const fakeRedis = makeFakeRedis(async () => {
      if (!firstCallerSeen) {
        firstCallerSeen = true;
        return [1, 'half_open_probe'];
      }
      return [0, 'half_open'];
    });

    const cbA = new RedisBackedCircuitBreaker(fakeRedis as unknown as Redis);
    const cbB = new RedisBackedCircuitBreaker(fakeRedis as unknown as Redis);
    const cbC = new RedisBackedCircuitBreaker(fakeRedis as unknown as Redis);

    const results = await Promise.all([
      cbA.isAvailable('google'),
      cbB.isAvailable('google'),
      cbC.isAvailable('google'),
    ]);

    const probeWinners = results.filter(r => r === true).length;
    const losers = results.filter(r => r === false).length;

    expect(probeWinners).toBe(1);
    expect(losers).toBe(2);
  });

  // §7.7.c: once the probe winner reports success, the breaker closes for
  // every subsequent caller. We model the cross-process state by sequencing
  // the eval responses: probe attempt → recordSuccess → next isAvailable.
  test('after probe success, subsequent callers see available=true (closed)', async () => {
    const fakeRedis = makeFakeRedis();
    fakeRedis.eval
      .mockResolvedValueOnce([1, 'half_open_probe']) // first isAvailable: probe acquired
      .mockResolvedValueOnce('half_open') // recordSuccess: prev state was half_open
      .mockResolvedValueOnce([1, 'closed']); // follow-up isAvailable: closed

    const cb = new RedisBackedCircuitBreaker(fakeRedis as unknown as Redis);

    expect(await cb.isAvailable('google')).toBe(true);
    await cb.recordSuccess('google');
    expect(await cb.isAvailable('google')).toBe(true);

    // Three eval calls — one per breaker op. Confirms scripts ran in order.
    expect(fakeRedis.eval).toHaveBeenCalledTimes(3);
  });
});
