import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { LLMBudgetExceededError } from '../llm/errors/llm.errors';

/**
 * Step 10 — Per-Project Execution Budget
 * =====================================================================
 * Bounds the LLM cost a single research project can incur. Two budgets
 * are tracked independently:
 *
 *   - `llm_calls`  — number of LLM round trips (cheap to count, sensitive
 *     to runaway loops in retry paths).
 *   - `tokens`     — sum of prompt + completion tokens (the actual cost
 *     proxy; same call can vary 100× in token count).
 *
 * The Lua scripts implement reserve / finalize / refund atomically so a
 * worker crash mid-call cannot leak budget. The reservation key carries a
 * TTL = max LLM call duration + buffer; a sweeper job refunds any
 * reservation whose TTL expires without finalize (worker died, network
 * partition, etc.). See `BudgetSweeperProcessor` for the sweeper.
 *
 * Redis key layout (all keys scoped per process via `keyPrefix` for tests):
 *   budget:{projectId}:llm_calls         hash of {used, limit}
 *   budget:{projectId}:tokens            hash of {used, limit}
 *   budget:{projectId}:res:{reservationId} hash of {kind, amount, createdAt}
 *
 * The hashes (rather than separate keys) let us atomically read + write
 * two related counters in one Lua call without ZSCAN.
 */

export type BudgetKind = 'llm_calls' | 'tokens';

export interface BudgetLimits {
  llm_calls: number;
  tokens: number;
}

export interface ReservationResult {
  /** Caller-issued opaque ID for finalize/refund. Empty string if rejected. */
  reservationId: string;
  /** True when the reservation was granted; false when the cap is reached. */
  ok: boolean;
  /** When ok=false, which counter was exhausted. */
  rejectedKind?: BudgetKind;
  /** Current after-reservation usage (post-increment when ok). */
  used: number;
  /** Effective limit at decision time. */
  limit: number;
}

export interface FinalizeResult {
  /** True iff the reservation was found and finalized (or refunded). */
  applied: boolean;
  /** Final usage after delta applied. */
  finalUsed: number;
}

export interface BudgetMetricsSink {
  increment(
    name: string,
    labels?: Record<string, string | number>,
    value?: number
  ): void;
  setGauge?(
    name: string,
    value: number,
    labels?: Record<string, string | number>
  ): void;
}

export interface BudgetServiceOptions {
  redis: Redis;
  defaultLimits: BudgetLimits;
  hardLimits?: Partial<BudgetLimits>;
  /** Reservation TTL in seconds. Must exceed the worst-case LLM call latency. */
  reservationTtlSeconds?: number;
  metrics?: BudgetMetricsSink;
}

const DEFAULT_RESERVATION_TTL_SECONDS = 600; // 10 min — covers Gemini timeouts

// ─────────────────────────────────────────────────────────────────────────────
// Lua scripts
//
// All scripts return `{ok, ...}` or `{rejected, kind, used, limit}` so the
// JS wrapper switches on the first element rather than parsing strings.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * KEYS[1] = budget:{projectId}:{kind}
 * KEYS[2] = budget:{projectId}:res:{reservationId}
 * ARGV    = limit, amount (optimistic charge), kind, reservationTtlSeconds, nowMs
 *
 * Atomically:
 *   1. Read current `used` from KEYS[1] (default 0).
 *   2. If used + amount > limit → return {0=rejected, kind, used, limit}.
 *   3. Else: HINCRBY used by amount, write reservation, set TTL.
 *      Return {1=ok, kind, used+amount, limit}.
 *
 * We charge optimistically to bound the maximum error from concurrent
 * reservations to `amount` per slot. Finalize corrects to actual usage.
 */
const LUA_RESERVE = `
local kind = ARGV[3]
local amount = tonumber(ARGV[2])
local limit = tonumber(ARGV[1])
local ttl = tonumber(ARGV[4])
local nowMs = ARGV[5]

local current = tonumber(redis.call('HGET', KEYS[1], 'used') or '0')
local effectiveLimit = tonumber(redis.call('HGET', KEYS[1], 'limit') or '0')
if effectiveLimit == 0 then effectiveLimit = limit end

if current + amount > effectiveLimit then
  return {0, kind, current, effectiveLimit}
end

redis.call('HINCRBY', KEYS[1], 'used', amount)
redis.call('HSET', KEYS[1], 'limit', effectiveLimit)

redis.call('HSET', KEYS[2],
  'kind', kind,
  'amount', tostring(amount),
  'createdAt', nowMs
)
redis.call('EXPIRE', KEYS[2], ttl)

return {1, kind, current + amount, effectiveLimit}
`.trim();

/**
 * KEYS[1] = budget:{projectId}:{kind}
 * KEYS[2] = budget:{projectId}:res:{reservationId}
 * ARGV    = actualAmount (delta vs. reserved), refundFlag (0|1)
 *
 * Two-mode operation:
 *   - Refund (refundFlag=1): subtract the original reserved amount.
 *     Used when the LLM call failed.
 *   - Commit (refundFlag=0): subtract reserved, add actual. Used on success
 *     so the actual token count replaces the optimistic estimate.
 *
 * Returns {1, finalUsed} on success, {0, currentUsed} if reservation missing
 * (already swept by the sweeper or never existed).
 */
const LUA_FINALIZE = `
local actual = tonumber(ARGV[1])
local refund = tonumber(ARGV[2])

local reserved = redis.call('HGET', KEYS[2], 'amount')
if not reserved then
  local current = tonumber(redis.call('HGET', KEYS[1], 'used') or '0')
  return {0, current}
end

local reservedAmount = tonumber(reserved)
redis.call('DEL', KEYS[2])

local delta
if refund == 1 then
  delta = -reservedAmount
else
  delta = actual - reservedAmount
end

local newUsed = redis.call('HINCRBY', KEYS[1], 'used', delta)
if newUsed < 0 then
  -- Floor at 0 if a previous sweeper already refunded; we cannot allow
  -- negative usage to confuse downstream gauges.
  redis.call('HSET', KEYS[1], 'used', '0')
  newUsed = 0
end

return {1, newUsed}
`.trim();

/**
 * KEYS[1] = budget:{projectId}:{kind}
 *
 * Returns the {used, limit} pair as a flat array so the wrapper can build a
 * typed result without an extra round trip. Used by status endpoints and
 * dashboards.
 */
const LUA_GET_USAGE = `
local used = tonumber(redis.call('HGET', KEYS[1], 'used') or '0')
local limit = tonumber(redis.call('HGET', KEYS[1], 'limit') or '0')
return {used, limit}
`.trim();

/**
 * Sweeper helper: list all reservation keys for a project. Returns the keys
 * verbatim — the JS wrapper checks TTL, then issues a refund per stale key.
 *
 * SCAN is used (not KEYS) to keep the operation non-blocking on large Redis
 * databases. The wrapper paginates the cursor.
 */

export class ProjectBudgetService {
  private readonly logger = new Logger(ProjectBudgetService.name);
  private readonly redis: Redis;
  private readonly defaultLimits: BudgetLimits;
  private readonly hardLimits: Partial<BudgetLimits>;
  private readonly reservationTtlSeconds: number;
  private readonly metrics?: BudgetMetricsSink;

  constructor(opts: BudgetServiceOptions) {
    this.redis = opts.redis;
    this.defaultLimits = opts.defaultLimits;
    this.hardLimits = opts.hardLimits ?? {};
    this.reservationTtlSeconds =
      opts.reservationTtlSeconds ?? DEFAULT_RESERVATION_TTL_SECONDS;
    this.metrics = opts.metrics;
  }

  /**
   * Reserve `amount` against the project's budget for `kind`. The
   * reservation is held for `reservationTtlSeconds` and MUST be either
   * finalized or refunded; otherwise the sweeper releases it.
   *
   * Returns `{ ok: false }` when the cap is reached — caller MUST translate
   * to `LLMBudgetExceededError` so BullMQ does not retry the same call.
   */
  async reserve(
    projectId: string,
    kind: BudgetKind,
    amount: number,
    reservationId: string,
    overrideLimit?: number
  ): Promise<ReservationResult> {
    const softLimit = overrideLimit ?? this.defaultLimits[kind];
    const hardLimit = this.hardLimits[kind];
    const limit =
      hardLimit === undefined ? softLimit : Math.min(softLimit, hardLimit);
    const counterKey = this.counterKey(projectId, kind);
    const reservationKey = this.reservationKey(projectId, reservationId);

    const raw = (await this.redis.eval(
      LUA_RESERVE,
      2,
      counterKey,
      reservationKey,
      String(limit),
      String(amount),
      kind,
      // Keep the reservation hash alive beyond the stale threshold so the
      // sweeper still has the `amount` needed to refund orphaned optimistic
      // charges. Without this grace window, Redis expiry can delete the only
      // refund metadata before the sweeper observes it.
      String(this.reservationTtlSeconds * 2),
      String(Date.now())
    )) as [number, string, number, number];

    const [okFlag, returnedKind, used, returnedLimit] = raw;
    const ok = okFlag === 1;
    const result: ReservationResult = {
      ok,
      reservationId: ok ? reservationId : '',
      used,
      limit: returnedLimit,
      rejectedKind: ok ? undefined : (returnedKind as BudgetKind),
    };

    this.metrics?.increment('budget_reserve_total', {
      kind,
      outcome: ok ? 'granted' : 'rejected',
    });

    return result;
  }

  /**
   * Convert a rejected reservation to the typed permanent error so callers
   * can `throw budget.toRejectionError(...)` without re-deriving labels.
   */
  toRejectionError(
    projectId: string,
    result: ReservationResult
  ): LLMBudgetExceededError {
    const kind = result.rejectedKind ?? 'llm_calls';
    return new LLMBudgetExceededError(
      projectId,
      kind,
      result.limit,
      result.used
    );
  }

  /**
   * Finalize a reservation with the actual measured `amount`. If `refund` is
   * true, the entire reservation is rolled back (call failed). When false
   * (the success path), the reservation is committed and adjusted by
   * `actual - reservedAmount` so the counter reflects real usage.
   */
  async finalize(
    projectId: string,
    kind: BudgetKind,
    reservationId: string,
    actualAmount: number,
    refund: boolean
  ): Promise<FinalizeResult> {
    const counterKey = this.counterKey(projectId, kind);
    const reservationKey = this.reservationKey(projectId, reservationId);

    const raw = (await this.redis.eval(
      LUA_FINALIZE,
      2,
      counterKey,
      reservationKey,
      String(actualAmount),
      refund ? '1' : '0'
    )) as [number, number];

    const [appliedFlag, finalUsed] = raw;
    const applied = appliedFlag === 1;

    this.metrics?.increment('budget_finalize_total', {
      kind,
      outcome: refund ? 'refunded' : 'committed',
      reservation_found: applied ? 'true' : 'false',
    });
    this.metrics?.setGauge?.('budget_used', finalUsed, {
      project_id: projectId,
      kind,
    });

    return { applied, finalUsed };
  }

  async getUsage(
    projectId: string,
    kind: BudgetKind
  ): Promise<{ used: number; limit: number }> {
    const counterKey = this.counterKey(projectId, kind);
    const raw = (await this.redis.eval(LUA_GET_USAGE, 1, counterKey)) as [
      number,
      number,
    ];
    const [used, limit] = raw;
    return {
      used,
      // Mirror reserve()'s effective-limit logic so a status read before the
      // first reservation still reflects an active hard cap, not the (higher)
      // soft default.
      limit: limit > 0 ? limit : this.effectiveDefaultLimit(kind),
    };
  }

  /**
   * Sweep stale reservations whose TTL fired without finalize. Reservation
   * key carries TTL set on creation — Redis expiry handles deletion of the
   * res key, but the optimistic charge already applied to the counter. We
   * rely on a separate persistent record (the reservation hash with its
   * `amount`) to know how much to refund.
   *
   * Strategy: for each project we touched, scan `res:*` keys; for any key
   * still present (not yet expired) but older than TTL — refund. Redis
   * expiry usually handles this for us; the sweeper only catches Redis
   * configurations where TTL eviction is delayed under memory pressure.
   *
   * Returns the number of reservations refunded for observability.
   */
  async sweepProject(projectId: string): Promise<number> {
    const pattern = `${this.reservationKey(projectId, '')}*`;
    let cursor = '0';
    let refunded = 0;
    do {
      const [next, keys] = await this.redis.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        200
      );
      cursor = next;
      const reservationPrefix = this.reservationKey(projectId, '');
      for (const key of keys) {
        const data = await this.redis.hgetall(key);
        if (!data || !data.amount || !data.kind) continue;
        const createdAt = Number(data.createdAt ?? 0);
        if (!Number.isFinite(createdAt) || createdAt <= 0) continue;
        const ageMs = Date.now() - createdAt;
        if (ageMs < this.reservationTtlSeconds * 1000) continue;

        // Strip the known prefix rather than splitting on ':' so reservation
        // IDs that themselves contain ':' round-trip to the exact key finalize
        // must target — a mis-recovered ID would orphan the optimistic charge.
        const reservationId = key.startsWith(reservationPrefix)
          ? key.slice(reservationPrefix.length)
          : (key.split(':').pop() ?? '');
        const result = await this.finalize(
          projectId,
          data.kind as BudgetKind,
          reservationId,
          0,
          true
        );
        if (result.applied) refunded++;
      }
    } while (cursor !== '0');

    if (refunded > 0) {
      this.metrics?.increment('budget_sweeper_refunded_total', {}, refunded);
      this.logger.warn(
        `Sweeper refunded ${refunded} stale reservations for project ${projectId}`
      );
    }
    return refunded;
  }

  /** Test helper. Resets all budget keys for a project. */
  async resetForTest(projectId: string): Promise<void> {
    const counters = (['llm_calls', 'tokens'] as BudgetKind[]).map(k =>
      this.counterKey(projectId, k)
    );
    const reservations = await this.redis.keys(
      `${this.reservationKey(projectId, '')}*`
    );
    if (counters.length + reservations.length > 0) {
      await this.redis.del(...counters, ...reservations);
    }
  }

  private counterKey(projectId: string, kind: BudgetKind): string {
    return `budget:${projectId}:${kind}`;
  }

  /**
   * The limit reserve() would impose for `kind` on a fresh project: the soft
   * default, floored by any configured hard limit. Used by getUsage() so a
   * status read before the first reservation agrees with what reserve() does.
   */
  private effectiveDefaultLimit(kind: BudgetKind): number {
    const soft = this.defaultLimits[kind];
    const hard = this.hardLimits[kind];
    return hard === undefined ? soft : Math.min(soft, hard);
  }

  private reservationKey(projectId: string, reservationId: string): string {
    return `budget:${projectId}:res:${reservationId}`;
  }
}
