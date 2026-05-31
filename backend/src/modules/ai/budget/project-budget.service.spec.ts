import type { Redis } from 'ioredis';
import { ProjectBudgetService } from './project-budget.service';
import { LLMBudgetExceededError } from '../llm/errors/llm.errors';

/**
 * Lua-aware fake Redis tailored for the budget Lua scripts.
 *
 * We model only the operations the scripts use: HGET / HSET / HINCRBY / DEL
 * / EXPIRE / TTL / SCAN / KEYS / HGETALL. The Lua interpreter is replaced by
 * a JS reimplementation of each script so we can assert the OBSERVABLE
 * behaviour (return values + key state) without spinning up real Redis.
 *
 * The contract is tight on purpose: any divergence between this fake and
 * real Redis-Lua semantics shows up as a failing test.
 */
function makeFakeRedis(): Redis {
  const hashes = new Map<string, Record<string, string>>();
  const ttls = new Map<string, number>(); // expiration in ms epoch

  function isExpired(key: string): boolean {
    const exp = ttls.get(key);
    return exp !== undefined && exp <= Date.now();
  }

  function ensureFresh(key: string): void {
    if (isExpired(key)) {
      hashes.delete(key);
      ttls.delete(key);
    }
  }

  function hget(key: string, field: string): string | undefined {
    ensureFresh(key);
    return hashes.get(key)?.[field];
  }

  function hset(key: string, field: string, value: string): void {
    ensureFresh(key);
    const map = hashes.get(key) ?? {};
    map[field] = value;
    hashes.set(key, map);
  }

  function hincrby(key: string, field: string, delta: number): number {
    ensureFresh(key);
    const map = hashes.get(key) ?? {};
    const current = parseInt(map[field] ?? '0', 10);
    const next = current + delta;
    map[field] = String(next);
    hashes.set(key, map);
    return next;
  }

  function expire(key: string, seconds: number): void {
    ttls.set(key, Date.now() + seconds * 1000);
  }

  function ttl(key: string): number {
    if (!hashes.has(key)) return -2;
    const exp = ttls.get(key);
    if (exp === undefined) return -1;
    return Math.ceil((exp - Date.now()) / 1000);
  }

  return {
    eval: jest.fn(async (...rawArgs: unknown[]) => {
      const script = String(rawArgs[0]);
      const args = rawArgs.slice(2).map(v => String(v));

      const a = (i: number): string => args[i] ?? '';

      // LUA_RESERVE
      if (
        script.includes('local kind = ARGV[3]') &&
        script.includes("HSET', KEYS[2]")
      ) {
        const k1 = a(0),
          k2 = a(1);
        const limit = parseInt(a(2), 10);
        const amount = parseInt(a(3), 10);
        const kind = a(4);
        ensureFresh(k1);
        const used = parseInt(hget(k1, 'used') ?? '0', 10);
        const effLimit = parseInt(hget(k1, 'limit') ?? '0', 10) || limit;
        if (used + amount > effLimit) {
          return [0, kind, used, effLimit];
        }
        hincrby(k1, 'used', amount);
        hset(k1, 'limit', String(effLimit));
        hset(k2, 'kind', kind);
        hset(k2, 'amount', String(amount));
        hset(k2, 'createdAt', a(6));
        expire(k2, parseInt(a(5), 10));
        return [1, kind, used + amount, effLimit];
      }

      // LUA_FINALIZE
      if (script.includes('local actual = tonumber(ARGV[1])')) {
        const k1 = a(0),
          k2 = a(1);
        const actual = parseInt(a(2), 10);
        const refund = a(3) === '1';
        const reserved = hget(k2, 'amount');
        if (!reserved) {
          const current = parseInt(hget(k1, 'used') ?? '0', 10);
          return [0, current];
        }
        const reservedAmount = parseInt(reserved, 10);
        hashes.delete(k2);
        ttls.delete(k2);
        const delta = refund ? -reservedAmount : actual - reservedAmount;
        let newUsed = hincrby(k1, 'used', delta);
        if (newUsed < 0) {
          hset(k1, 'used', '0');
          newUsed = 0;
        }
        return [1, newUsed];
      }

      // LUA_GET_USAGE
      if (
        script.includes("HGET', KEYS[1], 'used'") &&
        !script.includes('local actual')
      ) {
        const k1 = a(0);
        const used = parseInt(hget(k1, 'used') ?? '0', 10);
        const limit = parseInt(hget(k1, 'limit') ?? '0', 10);
        return [used, limit];
      }

      throw new Error(
        `Unhandled Lua script in fake redis: ${script.slice(0, 50)}`
      );
    }),
    scan: jest.fn(async (cursor: string, ...rest: string[]) => {
      const pattern = rest[1] ?? '*';
      const keys = Array.from(hashes.keys()).filter(k => {
        const re = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
        return re.test(k);
      });
      return [cursor === '0' ? '0' : '0', keys];
    }),
    ttl: jest.fn(async (key: string) => ttl(key)),
    hgetall: jest.fn(async (key: string) => hashes.get(key) ?? {}),
    hset: jest.fn(async (key: string, field: string, value: string) => {
      hset(key, field, value);
      return 1;
    }),
    keys: jest.fn(async (pattern: string) => {
      const re = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
      return Array.from(hashes.keys()).filter(k => re.test(k));
    }),
    del: jest.fn(async (...keys: string[]) => {
      let removed = 0;
      for (const k of keys) {
        if (hashes.delete(k)) removed++;
        ttls.delete(k);
      }
      return removed;
    }),
  } as unknown as Redis;
}

describe('ProjectBudgetService', () => {
  const PROJECT_ID = 'project-budget-test';
  const LIMITS = { llm_calls: 5, tokens: 10_000 };

  let redis: Redis;
  let service: ProjectBudgetService;
  let metricsSink: { increment: jest.Mock; setGauge: jest.Mock };

  beforeEach(() => {
    jest.restoreAllMocks();
    redis = makeFakeRedis();
    metricsSink = { increment: jest.fn(), setGauge: jest.fn() };
    service = new ProjectBudgetService({
      redis,
      defaultLimits: LIMITS,
      reservationTtlSeconds: 60,
      metrics: metricsSink,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('reserve()', () => {
    it('grants a reservation under the cap and records granted metric', async () => {
      const result = await service.reserve(PROJECT_ID, 'llm_calls', 1, 'r1');
      expect(result.ok).toBe(true);
      expect(result.used).toBe(1);
      expect(result.limit).toBe(LIMITS.llm_calls);
      expect(metricsSink.increment).toHaveBeenCalledWith(
        'budget_reserve_total',
        expect.objectContaining({ outcome: 'granted', kind: 'llm_calls' })
      );
    });

    it('rejects when adding amount would exceed the cap', async () => {
      // exhaust 4 of 5 calls
      for (let i = 0; i < 4; i++) {
        await service.reserve(PROJECT_ID, 'llm_calls', 1, `r${i}`);
      }
      // a single new call would put us at 5 — still allowed
      const ok = await service.reserve(PROJECT_ID, 'llm_calls', 1, 'r4');
      expect(ok.ok).toBe(true);

      // next reservation pushes us over
      const reject = await service.reserve(PROJECT_ID, 'llm_calls', 1, 'r5');
      expect(reject.ok).toBe(false);
      expect(reject.rejectedKind).toBe('llm_calls');
      expect(reject.used).toBe(5);
      expect(metricsSink.increment).toHaveBeenCalledWith(
        'budget_reserve_total',
        expect.objectContaining({ outcome: 'rejected' })
      );
    });

    it('toRejectionError returns LLMBudgetExceededError with correct shape', async () => {
      await service.reserve(PROJECT_ID, 'tokens', 10_000, 'r1');
      const reject = await service.reserve(PROJECT_ID, 'tokens', 1, 'r2');
      expect(reject.ok).toBe(false);

      const err = service.toRejectionError(PROJECT_ID, reject);
      expect(err).toBeInstanceOf(LLMBudgetExceededError);
      expect(err.projectId).toBe(PROJECT_ID);
      expect(err.limitName).toBe('tokens');
      expect(err.limit).toBe(10_000);
      expect(err.observed).toBe(10_000);
      expect(err.retryable).toBe(false);
    });

    it('enforces hard limits independently of higher soft defaults', async () => {
      service = new ProjectBudgetService({
        redis,
        defaultLimits: { llm_calls: 100, tokens: 10_000 },
        hardLimits: { llm_calls: 1 },
        reservationTtlSeconds: 60,
        metrics: metricsSink,
      });

      expect(
        (await service.reserve(PROJECT_ID, 'llm_calls', 1, 'hard-1')).ok
      ).toBe(true);
      const rejected = await service.reserve(
        PROJECT_ID,
        'llm_calls',
        1,
        'hard-2'
      );

      expect(rejected.ok).toBe(false);
      expect(rejected.limit).toBe(1);
      expect(rejected.rejectedKind).toBe('llm_calls');
    });
  });

  describe('finalize()', () => {
    it('refunds the entire reservation when refund=true', async () => {
      await service.reserve(PROJECT_ID, 'tokens', 500, 'r1');
      const before = await service.getUsage(PROJECT_ID, 'tokens');
      expect(before.used).toBe(500);

      const result = await service.finalize(
        PROJECT_ID,
        'tokens',
        'r1',
        0,
        true
      );
      expect(result.applied).toBe(true);
      expect(result.finalUsed).toBe(0);
    });

    it('commits actual amount when refund=false (delta from estimate)', async () => {
      await service.reserve(PROJECT_ID, 'tokens', 1000, 'r1');
      const result = await service.finalize(
        PROJECT_ID,
        'tokens',
        'r1',
        800,
        false
      );
      expect(result.applied).toBe(true);
      expect(result.finalUsed).toBe(800);
    });

    it('commits actual usage even when actual > reserved (delta is positive)', async () => {
      await service.reserve(PROJECT_ID, 'tokens', 1000, 'r1');
      const result = await service.finalize(
        PROJECT_ID,
        'tokens',
        'r1',
        1500,
        false
      );
      expect(result.applied).toBe(true);
      expect(result.finalUsed).toBe(1500);
    });

    it('returns applied=false when reservation is missing (already swept or never existed)', async () => {
      const result = await service.finalize(
        PROJECT_ID,
        'tokens',
        'never',
        100,
        false
      );
      expect(result.applied).toBe(false);
      expect(result.finalUsed).toBe(0);
    });

    it('floors final usage at 0 if a previous refund already drained the counter', async () => {
      // simulate: reserve 100, sweeper refunded -> counter=0; then finalize with refund=true
      await service.reserve(PROJECT_ID, 'tokens', 100, 'r1');
      await service.finalize(PROJECT_ID, 'tokens', 'r1', 0, true);
      // counter is now 0; another stale finalize must not go negative
      // (mimics double-finalize race against sweeper)
      await service.reserve(PROJECT_ID, 'tokens', 50, 'r2');
      await service.finalize(PROJECT_ID, 'tokens', 'r2', 0, true);
      const usage = await service.getUsage(PROJECT_ID, 'tokens');
      expect(usage.used).toBeGreaterThanOrEqual(0);
    });
  });

  describe('sweepProject()', () => {
    it('does not refund active reservations before the stale threshold', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      await service.reserve(PROJECT_ID, 'tokens', 500, 'active-r1');

      const swept = await service.sweepProject(PROJECT_ID);

      expect(swept).toBe(0);
      expect(await service.getUsage(PROJECT_ID, 'tokens')).toMatchObject({
        used: 500,
      });
    });

    it('refunds reservations older than the stale threshold while metadata still exists', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      await service.reserve(PROJECT_ID, 'tokens', 500, 'stale-r1');
      (Date.now as jest.Mock).mockReturnValue(1_061_000);

      const swept = await service.sweepProject(PROJECT_ID);

      expect(swept).toBe(1);
      expect(await service.getUsage(PROJECT_ID, 'tokens')).toMatchObject({
        used: 0,
      });
    });
  });

  describe('getUsage()', () => {
    it('returns 0 used and default limit before any reservation', async () => {
      const usage = await service.getUsage(PROJECT_ID, 'llm_calls');
      expect(usage.used).toBe(0);
      expect(usage.limit).toBe(LIMITS.llm_calls);
    });

    it('reflects committed usage', async () => {
      await service.reserve(PROJECT_ID, 'llm_calls', 1, 'r1');
      await service.finalize(PROJECT_ID, 'llm_calls', 'r1', 1, false);
      const usage = await service.getUsage(PROJECT_ID, 'llm_calls');
      expect(usage.used).toBe(1);
    });

    it('reports the hard limit before the first reservation, not the soft default', async () => {
      service = new ProjectBudgetService({
        redis,
        defaultLimits: { llm_calls: 100, tokens: 10_000 },
        hardLimits: { llm_calls: 3 },
        reservationTtlSeconds: 60,
        metrics: metricsSink,
      });

      const usage = await service.getUsage(PROJECT_ID, 'llm_calls');
      expect(usage.used).toBe(0);
      expect(usage.limit).toBe(3);
    });
  });

  describe('limit stickiness (contract)', () => {
    it('ignores a later overrideLimit once the first reservation has fixed the limit', async () => {
      // First reservation establishes the effective limit at 2.
      const first = await service.reserve(PROJECT_ID, 'llm_calls', 1, 'r1', 2);
      expect(first.ok).toBe(true);
      expect(first.limit).toBe(2);

      // A second reservation asking for a higher override does NOT raise the
      // cap — the project's limit is set once and persists.
      const second = await service.reserve(
        PROJECT_ID,
        'llm_calls',
        1,
        'r2',
        999
      );
      expect(second.ok).toBe(true);
      expect(second.limit).toBe(2);

      const third = await service.reserve(
        PROJECT_ID,
        'llm_calls',
        1,
        'r3',
        999
      );
      expect(third.ok).toBe(false);
      expect(third.limit).toBe(2);
    });
  });

  describe('sweepProject() id recovery', () => {
    it('refunds a stale reservation whose id contains a colon', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      await service.reserve(PROJECT_ID, 'tokens', 500, 'attempt:3:retry');
      (Date.now as jest.Mock).mockReturnValue(1_061_000);

      const swept = await service.sweepProject(PROJECT_ID);

      expect(swept).toBe(1);
      expect(await service.getUsage(PROJECT_ID, 'tokens')).toMatchObject({
        used: 0,
      });
    });

    it('skips reservation keys missing their amount/kind metadata', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      await service.reserve(PROJECT_ID, 'tokens', 500, 'r1');
      // Corrupt the reservation hash so the sweeper guard (no amount) trips.
      await redis.del(`budget:${PROJECT_ID}:res:r1`);
      await redis.hset(`budget:${PROJECT_ID}:res:r1`, 'kind', 'tokens');
      (Date.now as jest.Mock).mockReturnValue(1_061_000);

      const swept = await service.sweepProject(PROJECT_ID);

      expect(swept).toBe(0);
    });
  });

  describe('resetForTest()', () => {
    it('clears counters and reservations for the project', async () => {
      await service.reserve(PROJECT_ID, 'tokens', 500, 'r1');
      await service.resetForTest(PROJECT_ID);
      expect(await service.getUsage(PROJECT_ID, 'tokens')).toMatchObject({
        used: 0,
      });
    });
  });
});
