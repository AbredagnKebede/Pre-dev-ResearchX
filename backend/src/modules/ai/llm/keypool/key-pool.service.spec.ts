/**
 * Unit tests for LLMKeyPoolService.
 *
 * Tests cover the TypeScript code path against a fake `redis.eval` per the
 * pattern established by `redis-circuit-breaker.util.spec.ts`. The Lua scripts
 * themselves are exercised by `key-pool.service.integration.spec.ts` (skipped
 * unless REDIS_URL is set), which proves cross-process correctness.
 */

import { KeyPoolConfigLoader, type KeyPoolConfig } from './key-pool.config';
import {
  LLMKeyPoolService,
  classifyError,
  isIntraProviderRetryable,
} from './key-pool.service';
import {
  LLMProviderError,
  LLMProviderKeysExhaustedError,
  LLMProviderValidationError,
  LLMRateLimitError,
  LLMResourceLimitError,
  LLMServiceUnavailableError,
  LLMTimeoutError,
} from '../errors/llm.errors';
import type { KeyLease, KeyOutcome } from './key-pool.types';

// ─── Fakes & helpers ───────────────────────────────────────────────────────

type EvalImpl = (
  script: string,
  numKeys: number,
  ...argv: string[]
) => Promise<unknown>;

interface FakeRedis {
  eval: jest.Mock<Promise<unknown>, Parameters<EvalImpl>>;
}

function makeFakeRedis(evalImpl?: EvalImpl): FakeRedis {
  return {
    eval: jest.fn(
      evalImpl ?? (async () => [0, '', '0,0,0,0,0', -1])
    ) as FakeRedis['eval'],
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
      ) => calls.increment.push({ name, labels, value }),
      setGauge: (
        name: string,
        value: number,
        labels?: Record<string, string | number | boolean | undefined>
      ) => calls.gauge.push({ name, value, labels }),
    },
  };
}

function makeLogger() {
  const lines: { level: 'log' | 'warn' | 'debug'; message: string }[] = [];
  return {
    lines,
    sink: {
      log: (m: string) => lines.push({ level: 'log', message: m }),
      warn: (m: string) => lines.push({ level: 'warn', message: m }),
      debug: (m: string) => lines.push({ level: 'debug', message: m }),
    },
  };
}

const VALID_GEMINI_A = 'AIzaSyAaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPp00';
const VALID_GEMINI_B = 'AIzaSyDDifferentDifferentDifferentDifff1';
const VALID_GEMINI_C = 'AIzaSyEEthirdThirdThirdThirdThirdThird0000';

function configWithKeys(env: Record<string, string> = {}): KeyPoolConfig {
  return KeyPoolConfigLoader.load({
    LLM_KEY_POOL_ENABLED: 'true',
    GEMINI_API_KEY: VALID_GEMINI_A,
    GEMINI_API_KEY_1: VALID_GEMINI_B,
    GEMINI_API_KEY_2: VALID_GEMINI_C,
    ...env,
  } as NodeJS.ProcessEnv);
}

function emptyConfig(): KeyPoolConfig {
  return KeyPoolConfigLoader.load({} as NodeJS.ProcessEnv);
}

// =============================================================================
// 1. classifyError — the mapping table the design depends on
// =============================================================================

describe('classifyError', () => {
  it('maps LLMRateLimitError → rate_limited with retryAfter', () => {
    const err = new LLMRateLimitError('google', 30);
    expect(classifyError(err)).toEqual({
      kind: 'rate_limited',
      retryAfterSec: 30,
    });
  });

  it('maps LLMResourceLimitError(credits) → insufficient_credits (key-level)', () => {
    const err = new LLMResourceLimitError('openrouter', 'credits', 402);
    expect(classifyError(err)).toEqual({ kind: 'insufficient_credits' });
  });

  it('maps LLMResourceLimitError(tokens|size|quota) → permanent_failure (request-level, not key-level)', () => {
    for (const limitType of ['tokens', 'size', 'quota'] as const) {
      const err = new LLMResourceLimitError('google', limitType, 413);
      expect(classifyError(err)).toEqual({ kind: 'permanent_failure' });
    }
  });

  it('maps LLMTimeoutError → transient_failure', () => {
    expect(classifyError(new LLMTimeoutError('groq', 30000))).toEqual({
      kind: 'transient_failure',
    });
  });

  it('maps LLMServiceUnavailableError → transient_failure', () => {
    expect(classifyError(new LLMServiceUnavailableError('groq'))).toEqual({
      kind: 'transient_failure',
    });
  });

  it('maps LLMProviderValidationError 401 → auth_failed', () => {
    expect(
      classifyError(new LLMProviderValidationError('google', 'unauth', 401))
    ).toEqual({
      kind: 'auth_failed',
    });
  });

  it('maps LLMProviderValidationError 403 → auth_failed', () => {
    expect(
      classifyError(new LLMProviderValidationError('google', 'forbidden', 403))
    ).toEqual({
      kind: 'auth_failed',
    });
  });

  it('maps LLMProviderValidationError 400/422 → permanent_failure (do not blame the key)', () => {
    expect(
      classifyError(new LLMProviderValidationError('google', 'bad', 400))
    ).toEqual({
      kind: 'permanent_failure',
    });
    expect(
      classifyError(new LLMProviderValidationError('google', 'bad', 422))
    ).toEqual({
      kind: 'permanent_failure',
    });
  });

  it('maps a generic LLMProviderError 5xx → transient_failure', () => {
    expect(classifyError(new LLMProviderError('boom', 'google', 502))).toEqual({
      kind: 'transient_failure',
    });
  });

  it('maps unknown errors to transient_failure as a safe default', () => {
    expect(classifyError(new Error('something blew up'))).toEqual({
      kind: 'transient_failure',
    });
  });
});

describe('isIntraProviderRetryable', () => {
  it.each([
    ['rate_limited', true],
    ['transient_failure', true],
    ['probe_failed', true],
    ['auth_failed', false],
    ['insufficient_credits', false],
    ['permanent_failure', false],
    ['success', false],
  ] as const)('outcome=%s → retryable=%s', (kind, expected) => {
    const outcome = { kind } as KeyOutcome;
    expect(isIntraProviderRetryable(outcome)).toBe(expected);
  });
});

// =============================================================================
// 2. leaseKey — provider config absence + Lua return contract + fail-open
// =============================================================================

describe('LLMKeyPoolService.leaseKey', () => {
  it('returns null when the provider has no keys configured', async () => {
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config: emptyConfig() });
    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
    });
    expect(lease).toBeNull();
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('returns a KeyLease when Lua reports a chosen key', async () => {
    const config = configWithKeys();
    const chosenKeyId = config.providers.get('google')!.keys[1]!.id;
    const redis = makeFakeRedis(async () => [1, chosenKeyId, '3,2,1,0,0', 0]);
    const metrics = makeMetricSink();
    const svc = new LLMKeyPoolService({ redis, config, metrics: metrics.sink });

    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
    });

    expect(lease).not.toBeNull();
    expect(lease!.provider).toBe('google');
    expect(lease!.keyId).toBe(chosenKeyId);
    expect(lease!.slot).toBe(1);
    expect(lease!.source).toBe('redis');
    expect(lease!.isProbe).toBe(false);

    expect(metrics.calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_keypool_lease_total',
        labels: expect.objectContaining({
          outcome: 'success',
          key_id: chosenKeyId,
        }),
      })
    );
  });

  it('returns null when Lua reports exhaustion and records the exhausted metric', async () => {
    const redis = makeFakeRedis(async () => [0, '', '3,0,3,0,0', 45]);
    const metrics = makeMetricSink();
    const svc = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
      metrics: metrics.sink,
    });

    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
    });
    expect(lease).toBeNull();
    expect(metrics.calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_keypool_lease_total',
        labels: expect.objectContaining({ outcome: 'exhausted' }),
      })
    );
  });

  it('passes excludeKeyIds via ARGV so already-tried keys are skipped by Lua', async () => {
    const config = configWithKeys();
    const triedId = config.providers.get('google')!.keys[0]!.id;
    const redis = makeFakeRedis(async (_script, _n, ...argv) => {
      // Validate that the exclude count + list appear in the expected ARGV positions
      const excludeCount = Number.parseInt(argv[10]!, 10);
      expect(excludeCount).toBe(1);
      expect(argv[11]).toBe(triedId);
      return [1, config.providers.get('google')!.keys[1]!.id, '3,1,2,0,0', 0];
    });
    const svc = new LLMKeyPoolService({ redis, config });

    await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
      excludeKeyIds: [triedId],
    });

    expect(redis.eval).toHaveBeenCalledTimes(1);
  });

  it('passes isProbe=1 when the lease is for a probe attempt', async () => {
    const config = configWithKeys();
    const redis = makeFakeRedis(async (_script, _n, ...argv) => {
      expect(argv[2]).toBe('1');
      return [1, config.providers.get('google')!.keys[0]!.id, '3,3,0,0,0', 0];
    });
    const svc = new LLMKeyPoolService({ redis, config });

    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
      isProbe: true,
    });
    expect(lease!.isProbe).toBe(true);
  });

  it('falls back to in-memory round-robin when Redis throws (fail-open)', async () => {
    const redis = makeFakeRedis(async () => {
      throw new Error('ECONNREFUSED');
    });
    const metrics = makeMetricSink();
    const logger = makeLogger();
    const config = configWithKeys();
    const svc = new LLMKeyPoolService({
      redis,
      config,
      metrics: metrics.sink,
      logger: logger.sink,
    });

    const first = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
    });
    const second = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
    });
    const third = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
    });

    expect(first!.source).toBe('fail_open');
    expect(second!.source).toBe('fail_open');
    expect(third!.source).toBe('fail_open');
    expect([first!.slot, second!.slot, third!.slot]).toEqual([0, 1, 2]);

    const degradedCalls = metrics.calls.increment.filter(
      c => c.name === 'llm_keypool_redis_degraded_total'
    );
    expect(degradedCalls).toHaveLength(3);
    expect(
      logger.lines.some(
        l => l.level === 'warn' && l.message.includes('degraded')
      )
    ).toBe(true);
  });

  it('returns null when Lua reports a key_id that is not in the loaded config (inconsistency guard)', async () => {
    const redis = makeFakeRedis(async () => [1, 'ghost000', '3,3,0,0,0', 0]);
    const logger = makeLogger();
    const svc = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
      logger: logger.sink,
    });

    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
    });
    expect(lease).toBeNull();
    expect(logger.lines.some(l => l.message.includes('inconsistency'))).toBe(
      true
    );
  });

  it('encodes the daily cap into ARGV when provided', async () => {
    const config = configWithKeys();
    const redis = makeFakeRedis(async (_script, _n, ...argv) => {
      // dailyCap is ARGV[9] (1-indexed semantically: ARGV[1]..[N])
      // After numKeys=0, argv[0]=provider, so argv[8] is dailyCap
      expect(argv[8]).toBe('50');
      return [1, config.providers.get('google')!.keys[0]!.id, '3,3,0,0,0', 0];
    });
    const svc = new LLMKeyPoolService({ redis, config });

    await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 12,
      perKeyDailyCap: 50,
    });
    expect(redis.eval).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// 3. reportOutcome — outcome → Lua ARGV correctness + fail-open no-op
// =============================================================================

describe('LLMKeyPoolService.reportOutcome', () => {
  function leaseFor(
    provider: 'google' | 'groq' | 'openrouter',
    keyId: string
  ): KeyLease {
    return {
      provider,
      keyId,
      slot: 0,
      value: 'irrelevant',
      isProbe: false,
      leasedAt: Date.now(),
      source: 'redis',
    };
  }

  it('sends outcome=success and retryAfter=0', async () => {
    const redis = makeFakeRedis(async () => 'available');
    const svc = new LLMKeyPoolService({ redis, config: configWithKeys() });

    await svc.reportOutcome(leaseFor('google', 'abc12345'), {
      kind: 'success',
    });

    const argv = redis.eval.mock.calls[0]!.slice(2) as string[];
    expect(argv[2]).toBe('success');
    expect(argv[3]).toBe('0');
  });

  it('sends outcome=rate_limited with the upstream retryAfter forwarded', async () => {
    const redis = makeFakeRedis(async () => 'cooling');
    const svc = new LLMKeyPoolService({ redis, config: configWithKeys() });

    await svc.reportOutcome(leaseFor('google', 'abc12345'), {
      kind: 'rate_limited',
      retryAfterSec: 17,
    });

    const argv = redis.eval.mock.calls[0]!.slice(2) as string[];
    expect(argv[2]).toBe('rate_limited');
    expect(argv[3]).toBe('17');
  });

  it('sends outcome=auth_failed and logs a CRITICAL warning', async () => {
    const redis = makeFakeRedis(async () => 'revoked');
    const logger = makeLogger();
    const svc = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
      logger: logger.sink,
    });

    await svc.reportOutcome(leaseFor('google', 'abc12345'), {
      kind: 'auth_failed',
    });

    expect(redis.eval.mock.calls[0]![2] as string).toBe('google');
    expect(
      logger.lines.some(
        l => l.level === 'warn' && l.message.includes('CRITICAL')
      )
    ).toBe(true);
  });

  it('sends outcome=insufficient_credits for 402-class errors', async () => {
    const redis = makeFakeRedis(async () => 'long_cool');
    const svc = new LLMKeyPoolService({ redis, config: configWithKeys() });

    await svc.reportOutcome(leaseFor('openrouter', 'def67890'), {
      kind: 'insufficient_credits',
    });

    const argv = redis.eval.mock.calls[0]!.slice(2) as string[];
    expect(argv[2]).toBe('insufficient_credits');
  });

  it('skips Lua call entirely when the lease came from fail-open', async () => {
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config: configWithKeys() });

    const failOpenLease: KeyLease = {
      provider: 'google',
      keyId: 'abc12345',
      slot: 0,
      value: 'irrelevant',
      isProbe: false,
      leasedAt: Date.now(),
      source: 'fail_open',
    };
    await svc.reportOutcome(failOpenLease, { kind: 'success' });

    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('swallows Redis errors during report and increments the degraded metric', async () => {
    const redis = makeFakeRedis(async () => {
      throw new Error('boom');
    });
    const metrics = makeMetricSink();
    const logger = makeLogger();
    const svc = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
      metrics: metrics.sink,
      logger: logger.sink,
    });

    await expect(
      svc.reportOutcome(leaseFor('google', 'abc12345'), { kind: 'success' })
    ).resolves.toBeUndefined();

    expect(
      metrics.calls.increment.some(
        c =>
          c.name === 'llm_keypool_redis_degraded_total' &&
          c.labels?.op === 'report'
      )
    ).toBe(true);
    expect(
      logger.lines.some(
        l => l.level === 'warn' && l.message.includes('reportOutcome')
      )
    ).toBe(true);
  });

  it('emits outcome metric labelled with provider + outcome + key_id', async () => {
    const redis = makeFakeRedis(async () => 'cooling');
    const metrics = makeMetricSink();
    const svc = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
      metrics: metrics.sink,
    });

    await svc.reportOutcome(leaseFor('groq', 'xyz98765'), {
      kind: 'rate_limited',
      retryAfterSec: 5,
    });

    expect(metrics.calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_keypool_outcome_total',
        labels: expect.objectContaining({
          provider: 'groq',
          outcome: 'rate_limited',
          key_id: 'xyz98765',
        }),
      })
    );
  });
});

// =============================================================================
// 4. withKey — the integration of lease + fn + reportOutcome + retry
// =============================================================================

describe('LLMKeyPoolService.withKey', () => {
  function setupSvc(
    overrides: Partial<{
      leaseSequence: Array<{ ok: 0 | 1; keyId: string } | { degraded: true }>;
      report?: (...argv: string[]) => string;
      snapshot?: [number, number, number, number, number, number];
    }> = {}
  ) {
    const config = configWithKeys();
    const allKeys = config.providers.get('google')!.keys;
    const defaultSeq = allKeys.map(k => ({ ok: 1 as const, keyId: k.id }));
    const seq = overrides.leaseSequence ?? defaultSeq;

    let leaseIdx = 0;
    const redis = makeFakeRedis(async script => {
      if (script.includes("redis.call('INCR', chosenPrefix .. ':inflight')")) {
        const item = seq[leaseIdx++];
        if (!item) return [0, '', '3,0,3,0,0', 30];
        if ('degraded' in item) throw new Error('redis-degraded');
        if (item.ok === 0) return [0, '', '3,0,3,0,0', 30];
        return [1, item.keyId, '3,2,1,0,0', 0];
      }
      if (script.includes('DECR')) {
        return overrides.report?.(...[]) ?? 'available';
      }
      if (script.includes('return {total')) {
        return overrides.snapshot ?? [3, 0, 3, 0, 0, 30];
      }
      return 'available';
    });

    const metrics = makeMetricSink();
    const logger = makeLogger();
    const svc = new LLMKeyPoolService({
      redis,
      config,
      metrics: metrics.sink,
      logger: logger.sink,
    });
    return { svc, redis, metrics, logger, config };
  }

  it('returns fn(lease) result on first-try success', async () => {
    const { svc, redis } = setupSvc();
    const result = await svc.withKey(
      'google',
      async lease => ({ ok: true, used: lease.keyId }),
      { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
    );

    expect(result.ok).toBe(true);
    // 1 lease + 1 success report
    expect(redis.eval).toHaveBeenCalledTimes(2);
  });

  it('retries with a different key when fn throws LLMRateLimitError', async () => {
    const { svc, config } = setupSvc();
    const keys = config.providers.get('google')!.keys;
    const used: string[] = [];

    const result = await svc.withKey(
      'google',
      async lease => {
        used.push(lease.keyId);
        if (used.length === 1) {
          throw new LLMRateLimitError('google', 10);
        }
        return 'ok';
      },
      { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
    );

    expect(result).toBe('ok');
    expect(used).toHaveLength(2);
    expect(used[0]).not.toBe(used[1]);
    expect(keys.map(k => k.id)).toEqual(expect.arrayContaining(used));
  });

  it('retries with a different key when fn throws LLMTimeoutError', async () => {
    const { svc } = setupSvc();
    let attempts = 0;

    const result = await svc.withKey(
      'google',
      async () => {
        attempts++;
        if (attempts < 3) throw new LLMTimeoutError('google', 30000);
        return 'ok';
      },
      { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
    );

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
  });

  it('does NOT retry on LLMResourceLimitError(tokens) — permanent_failure bubbles up', async () => {
    const { svc } = setupSvc();
    let attempts = 0;
    const err = new LLMResourceLimitError('google', 'tokens', 413);

    await expect(
      svc.withKey(
        'google',
        async () => {
          attempts++;
          throw err;
        },
        { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
      )
    ).rejects.toBe(err);

    expect(attempts).toBe(1);
  });

  it('does NOT retry on auth_failed (401) — revokes the key and propagates immediately', async () => {
    const { svc } = setupSvc();
    let attempts = 0;
    const err = new LLMProviderValidationError('google', 'invalid key', 401);

    await expect(
      svc.withKey(
        'google',
        async () => {
          attempts++;
          throw err;
        },
        { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
      )
    ).rejects.toBe(err);

    expect(attempts).toBe(1);
  });

  it('does NOT retry on insufficient_credits (402) — propagates so on-call sees it', async () => {
    const { svc } = setupSvc();
    let attempts = 0;
    // Test config only seeds google keys; the outcome path is what matters here,
    // not the literal provider name on the error label.
    const err = new LLMResourceLimitError('google', 'credits', 402);

    await expect(
      svc.withKey(
        'google',
        async () => {
          attempts++;
          throw err;
        },
        { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
      )
    ).rejects.toBe(err);

    expect(attempts).toBe(1);
  });

  it('throws LLMProviderKeysExhaustedError when every key fails transiently', async () => {
    const { svc } = setupSvc();
    let attempts = 0;

    const promise = svc.withKey(
      'google',
      async () => {
        attempts++;
        throw new LLMRateLimitError('google', 10);
      },
      { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
    );

    await expect(promise).rejects.toBeInstanceOf(LLMProviderKeysExhaustedError);
    expect(attempts).toBe(3);
  });

  it('LLMProviderKeysExhaustedError extends LLMRateLimitError so shouldFailover sees it', async () => {
    const { svc } = setupSvc();

    try {
      await svc.withKey(
        'google',
        async () => {
          throw new LLMRateLimitError('google', 5);
        },
        { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
      );
      fail('expected to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(LLMProviderKeysExhaustedError);
      expect(err).toBeInstanceOf(LLMRateLimitError);
    }
  });

  it('preserves the last underlying error as `cause` on the exhausted error', async () => {
    const { svc } = setupSvc();
    const inner = new LLMRateLimitError('google', 7);

    try {
      await svc.withKey(
        'google',
        async () => {
          throw inner;
        },
        { model: 'gemini-1.5-flash', perKeyRpmCap: 12 }
      );
      fail('expected to throw');
    } catch (err) {
      expect((err as Error & { cause?: unknown }).cause).toBe(inner);
    }
  });

  it('throws LLMProviderKeysExhaustedError immediately when the provider has no keys configured', async () => {
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config: emptyConfig() });

    await expect(
      svc.withKey('google', async () => 'unused', {
        model: 'gemini-1.5-flash',
        perKeyRpmCap: 12,
      })
    ).rejects.toBeInstanceOf(LLMProviderKeysExhaustedError);
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('honours maxAttempts when explicitly provided (less than total keys)', async () => {
    const { svc } = setupSvc();
    let attempts = 0;

    await expect(
      svc.withKey(
        'google',
        async () => {
          attempts++;
          throw new LLMRateLimitError('google', 5);
        },
        { model: 'gemini-1.5-flash', perKeyRpmCap: 12, maxAttempts: 2 }
      )
    ).rejects.toBeInstanceOf(LLMProviderKeysExhaustedError);

    expect(attempts).toBe(2);
  });

  it('does not exceed the total key count even when maxAttempts is larger', async () => {
    const { svc } = setupSvc();
    let attempts = 0;

    await expect(
      svc.withKey(
        'google',
        async () => {
          attempts++;
          throw new LLMRateLimitError('google', 5);
        },
        { model: 'gemini-1.5-flash', perKeyRpmCap: 12, maxAttempts: 99 }
      )
    ).rejects.toBeInstanceOf(LLMProviderKeysExhaustedError);

    expect(attempts).toBe(3); // capped at config size
  });
});

// =============================================================================
// 5. getSnapshot — Lua return parsing + degraded fallback
// =============================================================================

describe('LLMKeyPoolService.getSnapshot', () => {
  it('parses [total, available, cooling, long_cool, revoked, minCool] from Lua', async () => {
    const redis = makeFakeRedis(async () => [5, 2, 2, 1, 0, 17]);
    const svc = new LLMKeyPoolService({ redis, config: configWithKeys() });

    const snap = await svc.getSnapshot('google');

    expect(snap).toEqual({
      provider: 'google',
      total: 5,
      available: 2,
      cooling: 2,
      long_cool: 1,
      revoked: 0,
    });
  });

  it('emits per-state gauges on every successful snapshot read (§4.8)', async () => {
    const redis = makeFakeRedis(async () => [5, 2, 2, 1, 0, 17]);
    const metrics = makeMetricSink();
    const svc = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
      metrics: metrics.sink,
    });

    await svc.getSnapshot('google');

    const gauges = metrics.calls.gauge;
    expect(
      gauges.find(g => g.name === 'llm_keypool_keys_total' && g.value === 5)
    ).toBeTruthy();
    expect(
      gauges.find(g => g.name === 'llm_keypool_keys_available' && g.value === 2)
    ).toBeTruthy();
    expect(
      gauges.find(g => g.name === 'llm_keypool_keys_cooling' && g.value === 2)
    ).toBeTruthy();
    expect(
      gauges.find(g => g.name === 'llm_keypool_keys_long_cool' && g.value === 1)
    ).toBeTruthy();
    expect(
      gauges.find(g => g.name === 'llm_keypool_keys_revoked' && g.value === 0)
    ).toBeTruthy();
    gauges.forEach(g => expect(g.labels).toEqual({ provider: 'google' }));
  });

  it('returns optimistic counts (everything available) when Redis errors', async () => {
    const redis = makeFakeRedis(async () => {
      throw new Error('redis-down');
    });
    const metrics = makeMetricSink();
    const svc = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
      metrics: metrics.sink,
    });

    const snap = await svc.getSnapshot('google');

    expect(snap.total).toBe(3);
    expect(snap.available).toBe(3);
    expect(snap.cooling).toBe(0);
    expect(
      metrics.calls.increment.some(
        c =>
          c.name === 'llm_keypool_redis_degraded_total' &&
          c.labels?.op === 'snapshot'
      )
    ).toBe(true);
  });

  it('returns zero-everywhere when the provider has no keys configured', async () => {
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config: emptyConfig() });

    const snap = await svc.getSnapshot('google');

    expect(snap).toEqual({
      provider: 'google',
      total: 0,
      available: 0,
      cooling: 0,
      long_cool: 0,
      revoked: 0,
    });
    expect(redis.eval).not.toHaveBeenCalled();
  });
});

// =============================================================================
// 6. isEnabled — proxies the config flag
// =============================================================================

describe('LLMKeyPoolService.isEnabled', () => {
  it('returns the config.enabled flag', () => {
    const redis = makeFakeRedis();
    const svcEnabled = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
    });
    expect(svcEnabled.isEnabled()).toBe(true);

    const svcDisabled = new LLMKeyPoolService({ redis, config: emptyConfig() });
    expect(svcDisabled.isEnabled()).toBe(false);
  });
});

// =============================================================================
// 7. Admin runbook surface (PR 5)
// =============================================================================

describe('LLMKeyPoolService.getKeyDetails', () => {
  it('returns one row per configured key with parsed numeric fields', async () => {
    const config = configWithKeys();
    const keyIds = config.providers.get('google')!.keys.map(k => k.id);
    const redis = makeFakeRedis(async () =>
      keyIds.map((id, i) => [
        id,
        i === 0 ? 'cooling' : 'available',
        i === 0 ? 'cooling' : 'available',
        i === 0 ? '45' : '0',
        '2',
        i === 0 ? '3' : '0',
        '0',
        i === 0 ? '2' : '0',
      ])
    );
    const svc = new LLMKeyPoolService({ redis, config });

    const details = await svc.getKeyDetails('google');

    expect(details).toHaveLength(3);
    expect(details[0]).toEqual({
      keyId: keyIds[0],
      state: 'cooling',
      effectiveState: 'cooling',
      cooldownRemainingSec: 45,
      inflight: 2,
      failures: 3,
      probeAttempts: 0,
      consecutive429: 2,
    });
    expect(details[1]!.state).toBe('available');
    expect(details[1]!.cooldownRemainingSec).toBe(0);
  });

  it('returns an empty array when the provider has no keys configured', async () => {
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config: emptyConfig() });

    expect(await svc.getKeyDetails('google')).toEqual([]);
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('returns an empty array and records a degraded metric on Redis error', async () => {
    const redis = makeFakeRedis(async () => {
      throw new Error('redis-down');
    });
    const metrics = makeMetricSink();
    const svc = new LLMKeyPoolService({
      redis,
      config: configWithKeys(),
      metrics: metrics.sink,
    });

    expect(await svc.getKeyDetails('google')).toEqual([]);
    expect(
      metrics.calls.increment.some(
        c =>
          c.name === 'llm_keypool_redis_degraded_total' &&
          c.labels?.op === 'details'
      )
    ).toBe(true);
  });
});

describe('LLMKeyPoolService.restoreKey', () => {
  it('sends the right ARGV and returns the previous state from Lua', async () => {
    const config = configWithKeys();
    const keyId = config.providers.get('google')!.keys[0]!.id;
    const redis = makeFakeRedis(async () => 'revoked');
    const svc = new LLMKeyPoolService({ redis, config });

    const result = await svc.restoreKey('google', keyId);

    expect(result.previousState).toBe('revoked');
    expect(result.provider).toBe('google');
    expect(result.keyId).toBe(keyId);
    expect(typeof result.restoredAt).toBe('number');

    const [, , ...argv] = redis.eval.mock.calls[0]! as unknown as [
      string,
      number,
      ...string[],
    ];
    expect(argv).toEqual(['google', keyId]);
  });

  it('emits a critical audit metric and logs at WARN', async () => {
    const config = configWithKeys();
    const keyId = config.providers.get('google')!.keys[0]!.id;
    const redis = makeFakeRedis(async () => 'cooling');
    const metrics = makeMetricSink();
    const logger = makeLogger();
    const svc = new LLMKeyPoolService({
      redis,
      config,
      metrics: metrics.sink,
      logger: logger.sink,
    });

    await svc.restoreKey('google', keyId);

    expect(metrics.calls.increment).toContainEqual(
      expect.objectContaining({
        name: 'llm_keypool_admin_restore_total',
        labels: expect.objectContaining({
          provider: 'google',
          key_id: keyId,
          previous_state: 'cooling',
        }),
      })
    );
    expect(
      logger.lines.some(
        l => l.level === 'warn' && l.message.includes('ADMIN RESTORE')
      )
    ).toBe(true);
  });

  it('throws when the keyId is not in the loaded config (no ghost restore)', async () => {
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config: configWithKeys() });

    await expect(svc.restoreKey('google', 'ghost00')).rejects.toThrow(
      /not found/
    );
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('throws when the provider has no keys at all', async () => {
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config: emptyConfig() });

    await expect(svc.restoreKey('google', 'anything')).rejects.toThrow(
      /no keys configured/
    );
  });
});

describe('LLMKeyPoolService.listConfiguredKeys', () => {
  it('returns id + slot for every key, with the raw value redacted', () => {
    const config = configWithKeys();
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config });

    const list = svc.listConfiguredKeys('google');

    expect(list).toHaveLength(3);
    list.forEach(entry => {
      expect(entry).toHaveProperty('keyId');
      expect(entry).toHaveProperty('slot');
      expect(entry).not.toHaveProperty('value');
    });
    expect(list.map(e => e.slot).sort()).toEqual([0, 1, 2]);
  });

  it('returns an empty array for providers without configured keys', () => {
    const redis = makeFakeRedis();
    const svc = new LLMKeyPoolService({ redis, config: emptyConfig() });
    expect(svc.listConfiguredKeys('groq')).toEqual([]);
  });
});
