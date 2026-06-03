import { Logger } from '@nestjs/common';
import type { LLMProviderName } from '../types/llm.types';
import {
  LLMProviderError,
  LLMProviderKeysExhaustedError,
  LLMProviderValidationError,
  LLMRateLimitError,
  LLMResourceLimitError,
  LLMServiceUnavailableError,
  LLMTimeoutError,
} from '../errors/llm.errors';
import type { KeyDescriptor, KeyPoolConfig } from './key-pool.config';
import type {
  KeyDetail,
  KeyLease,
  KeyOutcome,
  KeyPoolLoggerLike,
  KeyPoolMetricsLike,
  KeyPoolSnapshot,
  KeyRestoreResult,
  KeyState,
  WithKeyOptions,
} from './key-pool.types';

/**
 * Multi-key rotation pool. Owns the per-key state machine in Redis and
 * exposes `leaseKey` / `reportOutcome` primitives plus a high-level
 * `withKey` wrapper that handles intra-provider retry and outcome
 * classification.
 *
 * Cross-process correctness is established by two Lua scripts (`LUA_LEASE_KEY`
 * and `LUA_REPORT_OUTCOME`) that are atomic with respect to other workers.
 * This is the same atomicity pattern as `RedisBackedCircuitBreaker` — see
 * `redis-circuit-breaker.util.ts` for the canonical reference.
 *
 * Fail-open posture: if Redis errors (timeout, NOSCRIPT, etc.) we degrade to
 * an in-process round-robin across the configured keys with no state tracking,
 * mirroring the breaker's "miss the signal, keep the path open" decision in
 * `redis-circuit-breaker.util.ts:131-136`.
 *
 * Cluster-mode note: the Lua scripts construct Redis key names internally
 * from the provider + key_id ARGV inputs rather than passing them via KEYS,
 * because the candidate-key count is variable (up to 5). This works in
 * single-node Redis (the deployment target — see `RedisService` in
 * `backend/src/common/redis/redis.service.ts`). If/when this moves to Redis
 * Cluster, every constructed key shares the `{provider}` prefix so adding a
 * `{provider}` hash-tag to the prefix is sufficient.
 */

// ─── Tunables ──────────────────────────────────────────────────────────────

const WINDOW_SEC = 60;
const INFLIGHT_TTL_SEC = 60;
const FAILURE_COUNTER_TTL_SEC = 300;
const PROBE_COUNTER_TTL_SEC = 86_400;
const CONSECUTIVE_429_TTL_SEC = 7_200;
const RPM_BUCKET_TTL_SEC = WINDOW_SEC * 2;
const DAILY_QUOTA_TTL_SEC = 172_800;

const DEFAULT_FAILURE_THRESHOLD = 3;
const DEFAULT_PROBE_THRESHOLD = 3;
const DEFAULT_DAILY_429_THRESHOLD = 3;

// ─── Lua scripts ───────────────────────────────────────────────────────────

const LUA_LEASE_KEY = `
local provider          = ARGV[1]
local model             = ARGV[2]
local isProbe           = ARGV[3] == '1'
local perKeyRpmCap      = tonumber(ARGV[4])
local windowSec         = tonumber(ARGV[5])
local inflightTtlSec    = tonumber(ARGV[6])
local rpmBucketTtlSec   = tonumber(ARGV[7])
local dailyKey          = ARGV[8]
local dailyCap          = tonumber(ARGV[9])
local probeCounterTtl   = tonumber(ARGV[10])
local excludeCount      = tonumber(ARGV[11])
local keyStartIdx       = 12 + excludeCount

local exclude = {}
for i = 1, excludeCount do
  exclude[ARGV[11 + i]] = true
end

local now = redis.call('TIME')
local nowMs = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)
local nowSec = tonumber(now[1])
local windowBucket = math.floor(nowSec / windowSec)

local total = 0
local available_n, cooling_n, long_cool_n, revoked_n = 0, 0, 0, 0
local minCooldownRemainingSec = -1
local candidates = {}

for i = keyStartIdx, #ARGV do
  local keyId = ARGV[i]
  total = total + 1
  local prefix = 'llm:keypool:' .. provider .. ':' .. keyId
  local state = redis.call('GET', prefix .. ':state') or 'available'

  if state == 'cooling' or state == 'long_cool' then
    local coolUntilStr = redis.call('GET', prefix .. ':cooldown_at')
    local coolUntil = tonumber(coolUntilStr or '0')
    if coolUntil > 0 and nowMs >= coolUntil then
      redis.call('SET', prefix .. ':state', 'available')
      redis.call('DEL', prefix .. ':cooldown_at')
      state = 'available'
    elseif coolUntil > 0 then
      local remaining = math.ceil((coolUntil - nowMs) / 1000)
      if minCooldownRemainingSec == -1 or remaining < minCooldownRemainingSec then
        minCooldownRemainingSec = remaining
      end
    end
  end

  if state == 'available' then
    available_n = available_n + 1
    if not exclude[keyId] then
      local inflight = tonumber(redis.call('GET', prefix .. ':inflight') or '0')
      local rpmKey = prefix .. ':' .. model .. ':rpm:' .. windowBucket
      local rpmCount = tonumber(redis.call('GET', rpmKey) or '0')
      local dailyCount = 0
      if dailyCap > 0 then
        dailyCount = tonumber(redis.call('GET', prefix .. ':daily_quota:' .. dailyKey) or '0')
      end
      if rpmCount < perKeyRpmCap and (dailyCap == 0 or dailyCount < dailyCap) then
        table.insert(candidates, {keyId, inflight})
      end
    end
  elseif state == 'cooling' then
    cooling_n = cooling_n + 1
  elseif state == 'long_cool' then
    long_cool_n = long_cool_n + 1
  elseif state == 'revoked' then
    revoked_n = revoked_n + 1
  end
end

local snapshot = total .. ',' .. available_n .. ',' .. cooling_n .. ',' .. long_cool_n .. ',' .. revoked_n

if #candidates == 0 then
  return {0, '', snapshot, minCooldownRemainingSec}
end

table.sort(candidates, function(a, b) return a[2] < b[2] end)
local minInflight = candidates[1][2]
local ties = {}
for _, c in ipairs(candidates) do
  if c[2] == minInflight then table.insert(ties, c) end
end

local cursor = tonumber(redis.call('INCR', 'llm:keypool:' .. provider .. ':rr_cursor'))
local chosen = ties[((cursor - 1) % #ties) + 1]
local chosenKeyId = chosen[1]
local chosenPrefix = 'llm:keypool:' .. provider .. ':' .. chosenKeyId

redis.call('INCR', chosenPrefix .. ':inflight')
redis.call('EXPIRE', chosenPrefix .. ':inflight', inflightTtlSec)
local rpmKey = chosenPrefix .. ':' .. model .. ':rpm:' .. windowBucket
redis.call('INCR', rpmKey)
redis.call('EXPIRE', rpmKey, rpmBucketTtlSec)
if dailyCap > 0 then
  local dKey = chosenPrefix .. ':daily_quota:' .. dailyKey
  redis.call('INCR', dKey)
  redis.call('EXPIRE', dKey, ${DAILY_QUOTA_TTL_SEC})
end
if isProbe then
  redis.call('INCR', chosenPrefix .. ':probe_attempts')
  redis.call('EXPIRE', chosenPrefix .. ':probe_attempts', probeCounterTtl)
end

return {1, chosenKeyId, snapshot, 0}
`;

const LUA_REPORT_OUTCOME = `
local provider             = ARGV[1]
local keyId                = ARGV[2]
local outcome              = ARGV[3]
local retryAfterSec        = tonumber(ARGV[4])
local cooldownMaxSec       = tonumber(ARGV[5])
local creditsCooldownSec   = tonumber(ARGV[6])
local failureThreshold     = tonumber(ARGV[7])
local probeThreshold       = tonumber(ARGV[8])
local daily429Threshold    = tonumber(ARGV[9])
local longCoolSeconds      = tonumber(ARGV[10])
local failureCounterTtlSec = tonumber(ARGV[11])
local probeCounterTtlSec   = tonumber(ARGV[12])
local consec429TtlSec      = tonumber(ARGV[13])

local prefix = 'llm:keypool:' .. provider .. ':' .. keyId
local newInflight = redis.call('DECR', prefix .. ':inflight')
if newInflight < 0 then
  redis.call('SET', prefix .. ':inflight', '0')
end

if outcome == 'success' then
  redis.call('SET', prefix .. ':state', 'available')
  redis.call('DEL', prefix .. ':cooldown_at')
  redis.call('DEL', prefix .. ':failures')
  redis.call('DEL', prefix .. ':probe_attempts')
  redis.call('DEL', prefix .. ':consecutive_429')
  return 'available'
end

if outcome == 'auth_failed' then
  redis.call('SET', prefix .. ':state', 'revoked')
  redis.call('DEL', prefix .. ':cooldown_at')
  return 'revoked'
end

local now = redis.call('TIME')
local nowMs = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)

if outcome == 'insufficient_credits' then
  local untilMs = nowMs + creditsCooldownSec * 1000
  redis.call('SET', prefix .. ':state', 'long_cool')
  redis.call('SET', prefix .. ':cooldown_at', tostring(untilMs))
  redis.call('PEXPIRE', prefix .. ':cooldown_at', creditsCooldownSec * 1000 + 60000)
  return 'long_cool'
end

if outcome == 'rate_limited' then
  local c429 = redis.call('INCR', prefix .. ':consecutive_429')
  redis.call('EXPIRE', prefix .. ':consecutive_429', consec429TtlSec)
  if c429 >= daily429Threshold then
    local untilMs = nowMs + longCoolSeconds * 1000
    redis.call('SET', prefix .. ':state', 'long_cool')
    redis.call('SET', prefix .. ':cooldown_at', tostring(untilMs))
    redis.call('PEXPIRE', prefix .. ':cooldown_at', longCoolSeconds * 1000 + 60000)
    return 'long_cool'
  end
  local effectiveRetry = retryAfterSec
  if effectiveRetry <= 0 then effectiveRetry = 60 end
  local cooldownSec = math.min(effectiveRetry, cooldownMaxSec)
  local untilMs = nowMs + cooldownSec * 1000
  redis.call('SET', prefix .. ':state', 'cooling')
  redis.call('SET', prefix .. ':cooldown_at', tostring(untilMs))
  redis.call('PEXPIRE', prefix .. ':cooldown_at', cooldownSec * 1000 + 60000)
  return 'cooling'
end

if outcome == 'transient_failure' then
  local failures = redis.call('INCR', prefix .. ':failures')
  redis.call('EXPIRE', prefix .. ':failures', failureCounterTtlSec)
  if failures >= failureThreshold then
    local untilMs = nowMs + 60000
    redis.call('SET', prefix .. ':state', 'cooling')
    redis.call('SET', prefix .. ':cooldown_at', tostring(untilMs))
    redis.call('PEXPIRE', prefix .. ':cooldown_at', 120000)
    return 'cooling'
  end
  return 'available'
end

if outcome == 'probe_failed' then
  local probes = redis.call('INCR', prefix .. ':probe_attempts')
  redis.call('EXPIRE', prefix .. ':probe_attempts', probeCounterTtlSec)
  if probes >= probeThreshold then
    local untilMs = nowMs + longCoolSeconds * 1000
    redis.call('SET', prefix .. ':state', 'long_cool')
    redis.call('SET', prefix .. ':cooldown_at', tostring(untilMs))
    redis.call('PEXPIRE', prefix .. ':cooldown_at', longCoolSeconds * 1000 + 60000)
    return 'long_cool'
  end
  local untilMs = nowMs + 60000
  redis.call('SET', prefix .. ':state', 'cooling')
  redis.call('SET', prefix .. ':cooldown_at', tostring(untilMs))
  redis.call('PEXPIRE', prefix .. ':cooldown_at', 120000)
  return 'cooling'
end

return 'unchanged'
`;

/**
 * Per-key detail script — returns the full state of every key in the pool
 * for a provider. Used by the admin GET endpoint so on-call can see exactly
 * which key is cooling, for how long, and why. Read-only.
 */
const LUA_KEY_DETAILS = `
local provider = ARGV[1]
local now = redis.call('TIME')
local nowMs = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)
local results = {}

for i = 2, #ARGV do
  local keyId = ARGV[i]
  local prefix = 'llm:keypool:' .. provider .. ':' .. keyId
  local state = redis.call('GET', prefix .. ':state') or 'available'
  local coolUntil = tonumber(redis.call('GET', prefix .. ':cooldown_at') or '0')
  local inflight = tonumber(redis.call('GET', prefix .. ':inflight') or '0')
  local failures = tonumber(redis.call('GET', prefix .. ':failures') or '0')
  local probeAttempts = tonumber(redis.call('GET', prefix .. ':probe_attempts') or '0')
  local consecutive429 = tonumber(redis.call('GET', prefix .. ':consecutive_429') or '0')

  local effectiveState = state
  local cooldownRemainingSec = 0
  if (state == 'cooling' or state == 'long_cool') and coolUntil > 0 then
    if nowMs >= coolUntil then
      effectiveState = 'available'
    else
      cooldownRemainingSec = math.ceil((coolUntil - nowMs) / 1000)
    end
  end

  table.insert(results, {
    keyId,
    state,
    effectiveState,
    tostring(cooldownRemainingSec),
    tostring(inflight),
    tostring(failures),
    tostring(probeAttempts),
    tostring(consecutive429),
  })
end

return results
`;

/**
 * Restore script — wipes every counter and forces state back to 'available'.
 * Used by the admin restore endpoint after operator fixes a root cause
 * (key rotated upstream, credits topped up, etc.).
 */
const LUA_RESTORE_KEY = `
local provider = ARGV[1]
local keyId = ARGV[2]
local prefix = 'llm:keypool:' .. provider .. ':' .. keyId
local prev = redis.call('GET', prefix .. ':state') or 'available'
redis.call('SET', prefix .. ':state', 'available')
redis.call('DEL',
  prefix .. ':cooldown_at',
  prefix .. ':failures',
  prefix .. ':probe_attempts',
  prefix .. ':consecutive_429',
  prefix .. ':inflight'
)
return prev
`;

const LUA_SNAPSHOT = `
local provider = ARGV[1]
local total, available_n, cooling_n, long_cool_n, revoked_n = 0, 0, 0, 0, 0
local minCooldownRemainingSec = -1

local now = redis.call('TIME')
local nowMs = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)

for i = 2, #ARGV do
  local keyId = ARGV[i]
  total = total + 1
  local prefix = 'llm:keypool:' .. provider .. ':' .. keyId
  local state = redis.call('GET', prefix .. ':state') or 'available'

  local effectiveState = state
  if state == 'cooling' or state == 'long_cool' then
    local coolUntil = tonumber(redis.call('GET', prefix .. ':cooldown_at') or '0')
    if coolUntil > 0 and nowMs >= coolUntil then
      effectiveState = 'available'
    elseif coolUntil > 0 then
      local remaining = math.ceil((coolUntil - nowMs) / 1000)
      if minCooldownRemainingSec == -1 or remaining < minCooldownRemainingSec then
        minCooldownRemainingSec = remaining
      end
    end
  end

  if effectiveState == 'available' then
    available_n = available_n + 1
  elseif effectiveState == 'cooling' then
    cooling_n = cooling_n + 1
  elseif effectiveState == 'long_cool' then
    long_cool_n = long_cool_n + 1
  elseif effectiveState == 'revoked' then
    revoked_n = revoked_n + 1
  end
end

return {total, available_n, cooling_n, long_cool_n, revoked_n, minCooldownRemainingSec}
`;

// ─── Service ───────────────────────────────────────────────────────────────

/**
 * Narrow port the service depends on instead of the full `ioredis.Redis` type.
 *
 * Why: `Redis['eval']` has six overloads (callback-style, buffer-script,
 * varargs-vs-array) which makes it impossible to declare a structurally-
 * compatible mock without an `as any` cast at every test seam. Depending on
 * this single-signature interface keeps the production wiring honest
 * (real `Redis` satisfies it via the matching overload) while letting the
 * spec inject a plain jest mock with a single call signature.
 */
export interface RedisEvalClient {
  eval(script: string, numkeys: number, ...args: string[]): Promise<unknown>;
}

export interface KeyPoolServiceOptions {
  readonly redis: RedisEvalClient;
  readonly config: KeyPoolConfig;
  readonly metrics?: KeyPoolMetricsLike;
  readonly logger?: KeyPoolLoggerLike;
}

export class LLMKeyPoolService {
  private readonly redis: RedisEvalClient;
  private readonly config: KeyPoolConfig;
  private readonly metrics: KeyPoolMetricsLike | undefined;
  private readonly logger: KeyPoolLoggerLike;
  private readonly failOpenCursor = new Map<LLMProviderName, number>();

  constructor(opts: KeyPoolServiceOptions) {
    this.redis = opts.redis;
    this.config = opts.config;
    this.metrics = opts.metrics;
    this.logger = opts.logger ?? buildDefaultLogger();
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  /**
   * Atomically lease the least-loaded available key for `provider` honouring
   * the per-key-per-model RPM cap and the optional per-key daily cap.
   *
   * Returns `null` when no key is available (every key cooling/revoked, or
   * the provider is not in the pool). Returns a `fail_open` lease when Redis
   * is degraded — callers must respect this signal and skip state updates.
   */
  async leaseKey(
    provider: LLMProviderName,
    opts: {
      model: string;
      perKeyRpmCap: number;
      perKeyDailyCap?: number;
      isProbe?: boolean;
      excludeKeyIds?: ReadonlyArray<string>;
    }
  ): Promise<KeyLease | null> {
    const providerCfg = this.config.providers.get(provider);
    if (!providerCfg || providerCfg.keys.length === 0) return null;

    const today = currentUtcYyyymmdd();
    const excludeIds = opts.excludeKeyIds ?? [];

    try {
      const argv = [
        provider,
        opts.model,
        opts.isProbe ? '1' : '0',
        String(opts.perKeyRpmCap),
        String(WINDOW_SEC),
        String(INFLIGHT_TTL_SEC),
        String(RPM_BUCKET_TTL_SEC),
        today,
        String(opts.perKeyDailyCap ?? 0),
        String(PROBE_COUNTER_TTL_SEC),
        String(excludeIds.length),
        ...excludeIds,
        ...providerCfg.keys.map(k => k.id),
      ];

      const result = (await this.redis.eval(LUA_LEASE_KEY, 0, ...argv)) as [
        number,
        string,
        string,
        number,
      ];

      const [ok, chosenKeyId] = result;

      if (ok !== 1 || !chosenKeyId) {
        this.metrics?.increment('llm_keypool_lease_total', {
          provider,
          outcome: 'exhausted',
        });
        return null;
      }

      const descriptor = providerCfg.keys.find(k => k.id === chosenKeyId);
      if (!descriptor) {
        this.logger.warn(
          `KeyPool inconsistency: leased key_id ${chosenKeyId} not in config for ${provider}`
        );
        return null;
      }

      this.metrics?.increment('llm_keypool_lease_total', {
        provider,
        outcome: 'success',
        key_id: chosenKeyId,
        is_probe: opts.isProbe ?? false,
      });

      return {
        provider,
        keyId: chosenKeyId,
        slot: descriptor.slot,
        value: descriptor.value,
        isProbe: opts.isProbe ?? false,
        leasedAt: Date.now(),
        source: 'redis',
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `KeyPool leaseKey degraded for ${provider}; using in-memory round-robin. ${msg}`
      );
      this.metrics?.increment('llm_keypool_redis_degraded_total', {
        provider,
        op: 'lease',
      });
      return this.leaseKeyFailOpen(provider, providerCfg.keys);
    }
  }

  /**
   * Apply the state transition for the outcome of a leased call. No-op when
   * the lease was issued via fail-open (Redis was degraded at lease time, so
   * there is no Redis state to mutate). Errors during reportOutcome are
   * swallowed and logged — a missed transition is preferable to taking down
   * the caller because Redis hiccuped.
   */
  async reportOutcome(lease: KeyLease, outcome: KeyOutcome): Promise<void> {
    this.metrics?.increment('llm_keypool_outcome_total', {
      provider: lease.provider,
      outcome: outcome.kind,
      key_id: lease.keyId,
    });

    if (outcome.kind === 'auth_failed') {
      this.logger.warn(
        `KeyPool CRITICAL: key ${lease.provider}/${lease.keyId} revoked (auth_failed); restore via admin endpoint after env-fix`
      );
    }

    if (lease.source === 'fail_open') return;

    try {
      const retryAfter =
        outcome.kind === 'rate_limited' ? (outcome.retryAfterSec ?? 0) : 0;
      const argv = [
        lease.provider,
        lease.keyId,
        outcome.kind,
        String(retryAfter),
        String(this.config.cooldownMaxSec),
        String(this.config.creditsCooldownSec),
        String(DEFAULT_FAILURE_THRESHOLD),
        String(DEFAULT_PROBE_THRESHOLD),
        String(DEFAULT_DAILY_429_THRESHOLD),
        String(secondsUntilUtcMidnight()),
        String(FAILURE_COUNTER_TTL_SEC),
        String(PROBE_COUNTER_TTL_SEC),
        String(CONSECUTIVE_429_TTL_SEC),
      ];

      const newState = (await this.redis.eval(
        LUA_REPORT_OUTCOME,
        0,
        ...argv
      )) as string;

      this.logger.debug(
        `KeyPool ${lease.provider}/${lease.keyId} ${outcome.kind} → ${newState}`
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `KeyPool reportOutcome degraded for ${lease.provider}/${lease.keyId}; transition lost. ${msg}`
      );
      this.metrics?.increment('llm_keypool_redis_degraded_total', {
        provider: lease.provider,
        op: 'report',
      });
    }
  }

  /**
   * Read-only snapshot of the pool state for `provider`. Used by the error
   * class (for forensic detail) and by the runbook endpoint. Fail-open here
   * means "report all keys as available" — degraded observability is better
   * than blocking the caller on a Redis hiccup.
   */
  async getSnapshot(provider: LLMProviderName): Promise<KeyPoolSnapshot> {
    const providerCfg = this.config.providers.get(provider);
    if (!providerCfg || providerCfg.keys.length === 0) {
      return {
        provider,
        total: 0,
        available: 0,
        cooling: 0,
        long_cool: 0,
        revoked: 0,
      };
    }

    try {
      const argv = [provider, ...providerCfg.keys.map(k => k.id)];
      const result = (await this.redis.eval(LUA_SNAPSHOT, 0, ...argv)) as [
        number,
        number,
        number,
        number,
        number,
        number,
      ];

      const [total, available, cooling, long_cool, revoked] = result;

      // Emit the per-state gauges on every snapshot read. This is the only
      // call-site that has the authoritative counts, so the admin endpoint
      // double-serves as the gauge refresh trigger. A scheduled emitter
      // would be cleaner but adds a cross-process timer that we don't yet
      // need — `GET /admin/llm/keys` is polled by dashboards anyway.
      this.metrics?.setGauge?.('llm_keypool_keys_total', total, { provider });
      this.metrics?.setGauge?.('llm_keypool_keys_available', available, {
        provider,
      });
      this.metrics?.setGauge?.('llm_keypool_keys_cooling', cooling, {
        provider,
      });
      this.metrics?.setGauge?.('llm_keypool_keys_long_cool', long_cool, {
        provider,
      });
      this.metrics?.setGauge?.('llm_keypool_keys_revoked', revoked, {
        provider,
      });

      return { provider, total, available, cooling, long_cool, revoked };
    } catch (error) {
      this.logger.warn(
        `KeyPool snapshot degraded for ${provider}; reporting optimistic counts.`
      );
      this.metrics?.increment('llm_keypool_redis_degraded_total', {
        provider,
        op: 'snapshot',
      });
      return {
        provider,
        total: providerCfg.keys.length,
        available: providerCfg.keys.length,
        cooling: 0,
        long_cool: 0,
        revoked: 0,
      };
    }
  }

  /**
   * Per-key state detail for the admin runbook. Returns one entry per
   * configured key — including revoked / cooling keys so operators can see
   * exactly which key is in which state and act on it.
   *
   * Fails by returning an empty array on Redis errors. The caller (admin
   * controller) should surface this as a 503-equivalent because operators
   * need accurate state to make decisions.
   */
  async getKeyDetails(provider: LLMProviderName): Promise<KeyDetail[]> {
    const providerCfg = this.config.providers.get(provider);
    if (!providerCfg || providerCfg.keys.length === 0) return [];

    try {
      const argv = [provider, ...providerCfg.keys.map(k => k.id)];
      const rows = (await this.redis.eval(
        LUA_KEY_DETAILS,
        0,
        ...argv
      )) as Array<
        [string, string, string, string, string, string, string, string]
      >;

      return rows.map(
        ([
          keyId,
          state,
          effectiveState,
          cooldownRemainingSec,
          inflight,
          failures,
          probeAttempts,
          consecutive429,
        ]) => ({
          keyId,
          state: state as KeyState,
          effectiveState: effectiveState as KeyState,
          cooldownRemainingSec: Number.parseInt(cooldownRemainingSec, 10),
          inflight: Number.parseInt(inflight, 10),
          failures: Number.parseInt(failures, 10),
          probeAttempts: Number.parseInt(probeAttempts, 10),
          consecutive429: Number.parseInt(consecutive429, 10),
        })
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `KeyPool getKeyDetails degraded for ${provider}; admin runbook will show no data. ${msg}`
      );
      this.metrics?.increment('llm_keypool_redis_degraded_total', {
        provider,
        op: 'details',
      });
      return [];
    }
  }

  /**
   * Admin override — force a key back to `available` and wipe every counter.
   *
   * Used after an operator has fixed the upstream root cause (rotated a
   * leaked key, topped up credits, etc.) and wants to immediately re-admit
   * the key into rotation rather than wait out the long_cool TTL.
   *
   * Throws if the keyId is not present in the loaded config — preventing
   * silently restoring a ghost key that won't survive a process restart.
   */
  async restoreKey(
    provider: LLMProviderName,
    keyId: string
  ): Promise<KeyRestoreResult> {
    const providerCfg = this.config.providers.get(provider);
    if (!providerCfg || providerCfg.keys.length === 0) {
      throw new Error(`KeyPool: provider ${provider} has no keys configured`);
    }
    const known = providerCfg.keys.find(k => k.id === keyId);
    if (!known) {
      throw new Error(
        `KeyPool: key_id ${keyId} not found for provider ${provider}`
      );
    }

    const previousState = (await this.redis.eval(
      LUA_RESTORE_KEY,
      0,
      provider,
      keyId
    )) as string;

    this.logger.warn(
      `KeyPool ADMIN RESTORE: ${provider}/${keyId} state ${previousState} → available (manual override)`
    );
    this.metrics?.increment('llm_keypool_admin_restore_total', {
      provider,
      key_id: keyId,
      previous_state: previousState,
    });

    return {
      provider,
      keyId,
      previousState: previousState as KeyState,
      restoredAt: Date.now(),
    };
  }

  /**
   * Exposes the configured key descriptors (id + slot only — value is
   * redacted by `KeyDescriptor.toJSON`) so the admin controller can render
   * a "what keys does this process know about" view without reaching into
   * the raw secret material.
   */
  listConfiguredKeys(
    provider: LLMProviderName
  ): Array<{ keyId: string; slot: number }> {
    const providerCfg = this.config.providers.get(provider);
    if (!providerCfg) return [];
    return providerCfg.keys.map(k => ({ keyId: k.id, slot: k.slot }));
  }

  /**
   * High-level wrapper. Leases a key, invokes `fn`, classifies any thrown
   * error, reports the outcome, and retries with a different key when the
   * outcome is transient (rate_limited, transient_failure, probe_failed).
   *
   * Stops retrying immediately on:
   *   - `auth_failed` (key is bad — propagate so on-call sees it)
   *   - `insufficient_credits` (per-key credit issue — propagate)
   *   - `permanent_failure` (request is malformed — propagate so the adapter's
   *     model-retry path can take over without blaming the key)
   *
   * Throws `LLMProviderKeysExhaustedError` when every key has been attempted
   * (bounded by `maxAttempts`, defaults to the configured key count). This
   * error extends `LLMRateLimitError` so the adapter's existing
   * `shouldFailover` routes it through the provider-failover chain.
   */
  async withKey<T>(
    provider: LLMProviderName,
    fn: (lease: KeyLease) => Promise<T>,
    opts: WithKeyOptions
  ): Promise<T> {
    const providerCfg = this.config.providers.get(provider);
    const total = providerCfg?.keys.length ?? 0;
    if (total === 0) {
      throw new LLMProviderKeysExhaustedError(provider, {
        provider,
        total: 0,
        available: 0,
        cooling: 0,
        long_cool: 0,
        revoked: 0,
      });
    }

    const maxAttempts = Math.max(1, Math.min(opts.maxAttempts ?? total, total));
    const triedKeyIds: string[] = [];
    let lastError: Error | undefined;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const lease = await this.leaseKey(provider, {
        model: opts.model,
        perKeyRpmCap: opts.perKeyRpmCap,
        perKeyDailyCap: opts.perKeyDailyCap,
        excludeKeyIds: triedKeyIds,
      });

      if (!lease) break;
      triedKeyIds.push(lease.keyId);

      let outcome: KeyOutcome | undefined;
      try {
        const result = await fn(lease);
        outcome = { kind: 'success' };
        await this.reportOutcome(lease, outcome);
        return result;
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        lastError = err;
        outcome = classifyError(err);
        await this.reportOutcome(lease, outcome);

        if (!isIntraProviderRetryable(outcome)) {
          throw err;
        }
      }
    }

    const snapshot = await this.getSnapshot(provider);
    const exhausted = new LLMProviderKeysExhaustedError(provider, snapshot);
    if (lastError) {
      (exhausted as Error & { cause?: unknown }).cause = lastError;
    }
    throw exhausted;
  }

  // ─── private ─────────────────────────────────────────────────────────────

  private leaseKeyFailOpen(
    provider: LLMProviderName,
    keys: ReadonlyArray<KeyDescriptor>
  ): KeyLease {
    const cursor = (this.failOpenCursor.get(provider) ?? 0) % keys.length;
    this.failOpenCursor.set(provider, cursor + 1);
    const descriptor = keys[cursor]!;
    return {
      provider,
      keyId: descriptor.id,
      slot: descriptor.slot,
      value: descriptor.value,
      isProbe: false,
      leasedAt: Date.now(),
      source: 'fail_open',
    };
  }
}

// ─── Error classification ──────────────────────────────────────────────────

/**
 * Map an LLM error class onto a key-pool outcome. Exported so tests can
 * verify the mapping table without going through the full `withKey` path.
 *
 * Mapping rationale:
 *   - LLMResourceLimitError(credits) → insufficient_credits (key-level fix needed)
 *   - LLMResourceLimitError(size/tokens/quota) → permanent_failure (request fault,
 *     not key fault — the adapter's model-retry path will take over)
 *   - LLMProviderValidationError 401/403 → auth_failed (revoke the key)
 *   - LLMProviderValidationError 4xx other → permanent_failure (request fault)
 *   - LLMRateLimitError / LLMTimeoutError / LLMServiceUnavailableError → transient
 */
export function classifyError(err: Error): KeyOutcome {
  if (err instanceof LLMResourceLimitError) {
    if (err.limitType === 'credits') return { kind: 'insufficient_credits' };
    return { kind: 'permanent_failure' };
  }
  if (err instanceof LLMRateLimitError) {
    return { kind: 'rate_limited', retryAfterSec: err.retryAfter };
  }
  if (
    err instanceof LLMTimeoutError ||
    err instanceof LLMServiceUnavailableError
  ) {
    return { kind: 'transient_failure' };
  }
  if (err instanceof LLMProviderValidationError) {
    if (err.statusCode === 401 || err.statusCode === 403) {
      return { kind: 'auth_failed' };
    }
    return { kind: 'permanent_failure' };
  }
  if (err instanceof LLMProviderError) {
    if (err.statusCode === 401 || err.statusCode === 403) {
      return { kind: 'auth_failed' };
    }
    if (err.statusCode === 429) return { kind: 'rate_limited' };
    if (err.statusCode && err.statusCode >= 500)
      return { kind: 'transient_failure' };
  }
  return { kind: 'transient_failure' };
}

export function isIntraProviderRetryable(outcome: KeyOutcome): boolean {
  return (
    outcome.kind === 'rate_limited' ||
    outcome.kind === 'transient_failure' ||
    outcome.kind === 'probe_failed'
  );
}

// ─── Time helpers ──────────────────────────────────────────────────────────

/**
 * Day key in UTC. Computed in Node rather than Redis Lua because cross-runtime
 * Lua date handling is fiddlier than the bounded-skew cost of a sub-second
 * Node↔Redis clock difference at the midnight boundary.
 */
function currentUtcYyyymmdd(): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function secondsUntilUtcMidnight(): number {
  const now = new Date();
  const tomorrow = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  return Math.max(60, Math.floor((tomorrow - now.getTime()) / 1000));
}

function buildDefaultLogger(): KeyPoolLoggerLike {
  const nestLogger = new Logger('LLMKeyPoolService');
  return {
    log: m => nestLogger.log(m),
    warn: m => nestLogger.warn(m),
    debug: m => nestLogger.debug(m),
  };
}

export const __TEST_ONLY__ = {
  LUA_LEASE_KEY,
  LUA_REPORT_OUTCOME,
  LUA_SNAPSHOT,
  WINDOW_SEC,
  INFLIGHT_TTL_SEC,
  DEFAULT_FAILURE_THRESHOLD,
  DEFAULT_PROBE_THRESHOLD,
  DEFAULT_DAILY_429_THRESHOLD,
};
