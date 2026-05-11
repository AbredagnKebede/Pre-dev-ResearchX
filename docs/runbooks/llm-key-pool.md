# LLM Multi-Key Rotation Pool — Operational Runbook

> **Audience:** On-call engineers responding to LLM-related pages.
> **Scope:** The `LLMKeyPoolService` rotation layer for Gemini, Groq, OpenRouter.
> **Architecture reference:** `docs/explanation_only/multi-key-rotation-architecture.md`.

---

## 0. Decision tree (read this first)

```
Page received → identify the metric / log line that fired
   │
   ├─ "llm_keypool_keys_available == 0 for provider X"
   │     → §3 (all keys down for one provider)
   │
   ├─ "llm_keypool_outcome_total{outcome:'auth_failed'} > 0"
   │     → §4 (key revoked — invalid auth)
   │
   ├─ "llm_keypool_outcome_total{outcome:'insufficient_credits'} > 0"
   │     → §5 (key on long_cool — 402 from upstream)
   │
   ├─ "llm_keypool_outcome_total{outcome:'daily_quota_suspected'} >= N"
   │     → §6 (key burned its daily cap)
   │
   ├─ "llm_keypool_redis_degraded_total{op:'lease'} > 0 over 5min"
   │     → §7 (Redis is unhealthy — pool is fail-open)
   │
   ├─ "llm.chat span with keyPoolExhausted:true >= 3/min"
   │     → §8 (provider-wide exhaustion + likely upstream issue)
   │
   └─ Anything else → §9 (general inspection commands)
```

---

## 1. Quick reference

### 1.1 Where the pool runs

- **NestJS API process** — registered in `backend/src/modules/ai/llm/llm.module.ts`. Exposes the admin endpoint.
- **BullMQ workers** — constructed once per worker pid by `workers/shared/src/ai-services-container.ts`. The pool that issues most leases lives here.

### 1.2 Admin endpoint surface

| Method | Path | Purpose |
|--------|------|---------|
| `GET`  | `/admin/llm/keys`                         | Snapshot + per-key detail for every provider. |
| `GET`  | `/admin/llm/keys/:provider`               | Same for one provider. |
| `POST` | `/admin/llm/keys/:provider/:keyId/restore`| Force `* → available`, wipe all counters. |

All three are guarded by `JwtAuthGuard` (same as `/admin/dead-letter`). Use your operator JWT.

### 1.3 Feature flags

| Flag                                | Default | Effect when ON |
|-------------------------------------|---------|----------------|
| `LLM_KEY_POOL_ENABLED`              | `false` | Activates the pool. With OFF, providers use slot-0 key only. |
| `LLM_KEY_POOL_AGGREGATE_GUARD`      | `true`  | Keeps the legacy per-provider RPM bucket as a sanity cap during the first 48h of rollout. Set to `false` after soak. |
| `LLM_KEY_COOLDOWN_MAX_SEC`          | `300`   | Caps `retry-after` honoring at 5min. |
| `LLM_KEY_CREDITS_COOLDOWN_SEC`      | `21600` | 6h cooldown for OpenRouter 402 (credit exhaustion). |

---

## 2. Reading pool state

### 2.1 Via the admin endpoint (preferred)

```bash
# Snapshot every provider:
curl -H "Authorization: Bearer $OPERATOR_JWT" \
     https://${HOST}/admin/llm/keys | jq

# Drill into one provider:
curl -H "Authorization: Bearer $OPERATOR_JWT" \
     https://${HOST}/admin/llm/keys/google | jq
```

Response shape (`GET /admin/llm/keys/google`):

```json
{
  "provider": "google",
  "configured": [ { "keyId": "abc12345", "slot": 0 }, ... ],
  "snapshot": {
    "provider": "google",
    "total": 5, "available": 3, "cooling": 1, "long_cool": 1, "revoked": 0
  },
  "keys": [
    {
      "keyId": "abc12345",
      "state": "cooling",         // raw on-disk state
      "effectiveState": "cooling", // what the next lease will see
      "cooldownRemainingSec": 42,
      "inflight": 0,
      "failures": 1,
      "probeAttempts": 0,
      "consecutive429": 2
    },
    ...
  ]
}
```

### 2.2 Direct Redis inspection (when the API process is down)

```bash
# Connect to the same Redis the workers use (REDIS_URL in .env).
redis-cli -u "$REDIS_URL" --scan --pattern 'llm:keypool:*' | head -30
redis-cli -u "$REDIS_URL" GET 'llm:keypool:google:abc12345:state'
redis-cli -u "$REDIS_URL" PTTL 'llm:keypool:google:abc12345:cooldown_at'
redis-cli -u "$REDIS_URL" GET 'llm:keypool:google:abc12345:failures'
redis-cli -u "$REDIS_URL" GET 'llm:keypool:google:abc12345:daily_quota:20260512'
```

Per-key Redis schema (canonical reference — keep in sync with §3.3 of the architecture doc):

```
llm:keypool:{provider}:{key_id}:state                        STR  available|cooling|long_cool|revoked
llm:keypool:{provider}:{key_id}:cooldown_at                  INT  ms-since-epoch (Redis TIME), absent when state is available
llm:keypool:{provider}:{key_id}:inflight                     INT  in-flight requests (TTL=60s)
llm:keypool:{provider}:{key_id}:failures                     INT  consecutive 5xx/timeout (TTL=300s)
llm:keypool:{provider}:{key_id}:probe_attempts               INT  failed probes since last success (TTL=24h)
llm:keypool:{provider}:{key_id}:consecutive_429              INT  consecutive 429s (TTL=2h)
llm:keypool:{provider}:{key_id}:daily_quota:{yyyymmdd}       INT  requests this UTC day (TTL=48h)
llm:keypool:{provider}:{key_id}:{model}:rpm:{window}         INT  per-key-per-model RPM bucket (TTL=120s)
llm:keypool:{provider}:rr_cursor                             INT  tie-break cursor
```

---

## 3. Scenario — `keys_available == 0` for one provider

**Symptom:** Dashboard shows `llm_keypool_keys_available{provider="X"} == 0`. New requests for that provider produce `LLMProviderKeysExhaustedError` and fail over to the next provider.

**Diagnosis order:**

1. `GET /admin/llm/keys/X` → check `snapshot.cooling`, `snapshot.long_cool`, `snapshot.revoked`.

2. Branch:
   - **All `cooling`** → upstream is throttling everything. Could be a real outage. Check upstream status page. Wait the indicated `cooldownRemainingSec`.
   - **All `long_cool`** → daily quota hit on every key. Either (a) traffic burned all 5 daily caps (real saturation — capacity-add ticket), or (b) all 5 keys are in the same account (config error — see §6.8 of the architecture doc).
   - **All `revoked`** → every key has been auth-rejected. Almost certainly a leaked-keys-rotated-upstream event. Check provider dashboard. Replace via §10.
   - **Mix of `cooling`/`long_cool`/`revoked` and total == configured count** → genuine multi-cause incident. Triage each key per §4–§6.

3. After remediation: confirm `available > 0` and that the provider failover chain stops hitting `keyPoolExhausted`.

---

## 4. Scenario — `auth_failed` (key revoked)

**Symptom:** `llm_keypool_outcome_total{outcome="auth_failed"}` increments. Log line: `KeyPool CRITICAL: key X/Y revoked (auth_failed); restore via admin endpoint after env-fix`.

**Likely causes (in order of likelihood):**

1. The key was leaked and the provider auto-revoked it (GitHub secret scanning is the #1 cause for free-tier keys).
2. Manual revocation at the provider console.
3. Provider key TTL expired (rare on free tier).
4. Typo introduced in `.env` (only seen at boot, not via auto-revoke).

**Action:**

```bash
# 1. Identify which key:
curl -H "Authorization: Bearer $OPERATOR_JWT" \
     https://${HOST}/admin/llm/keys/google | \
     jq '.keys[] | select(.state == "revoked")'

# 2. At the provider console, generate a replacement key for the SAME account
#    (so capacity stays at 5×). If you cannot identify which key is which:
#    the keyId is sha256(rawKey)[:8] — compute it locally to match:
echo -n 'AIzaSy...rawkey...' | sha256sum | head -c 8

# 3. Edit the `.env` (or your secret store) — replace the raw value at the
#    same slot (_API_KEY / _API_KEY_1..4). DO NOT change the slot index;
#    that would force a config drift between staging and prod.

# 4. Rolling restart of the API + workers (Pool reads keys at boot).

# 5. If you trust the original key is good (transient false-positive 401):
curl -X POST -H "Authorization: Bearer $OPERATOR_JWT" \
     https://${HOST}/admin/llm/keys/google/abc12345/restore
```

The `restore` endpoint emits `llm_keypool_admin_restore_total{provider, key_id, previous_state}`. Repeated restores on the same key over a short window is itself an alert-worthy smell — either upstream is mis-rejecting or the operator is overriding too aggressively.

---

## 5. Scenario — `insufficient_credits` (OpenRouter 402)

**Symptom:** `llm_keypool_outcome_total{outcome="insufficient_credits",provider="openrouter"}` increments. Key state is `long_cool` with `cooldownRemainingSec` ≈ 6h.

**Likely causes:**

1. The account behind that key has exhausted its OpenRouter credit balance.
2. The free-tier daily allowance is depleted (less common — usually surfaces as 429 not 402).

**Action:**

```bash
# 1. Identify the account: each OpenRouter key maps to one account. Operator
#    needs the slot index (0..4) → account-mapping notebook (out of band).
curl -H "Authorization: Bearer $OPERATOR_JWT" \
     https://${HOST}/admin/llm/keys/openrouter | \
     jq '.keys[] | select(.state == "long_cool")'

# 2. Top up credits at https://openrouter.ai/keys (for that account).

# 3. Optionally restore immediately — the 6h `long_cool` will auto-expire on
#    its own. Restore is for "I just topped up, don't wait 6 hours":
curl -X POST -H "Authorization: Bearer $OPERATOR_JWT" \
     https://${HOST}/admin/llm/keys/openrouter/abc12345/restore
```

---

## 6. Scenario — `daily_quota_suspected` (key burned daily cap)

**Symptom:** `llm_keypool_outcome_total{outcome="daily_quota_suspected"}` increments. Key transitions `cooling → long_cool` with `cooldownRemainingSec` set to seconds-until-UTC-midnight.

**Likely causes:**

1. Free-tier daily quota hit on that single key. Normal at high traffic.
2. The `probe_burns_quota` failsafe (§6.2 of the architecture doc) tripped — three probe leases in a row failed.

**Action:**

There is **no human action required for #1.** The key auto-recovers at UTC midnight. The architecture chose `long_cool` over `cooling` precisely to avoid burning the remaining quota on probes.

If #2 is happening to multiple keys simultaneously, that means upstream is broken in a way that mimics daily-cap behavior — escalate to the provider's status channel.

If it is happening to ONE key while the others on the same provider are healthy: that one account is hot. Either traffic is unbalanced (check `llm_keypool_lease_total{key_id}` distribution — should be roughly uniform) or this account is on a lower tier than the others (re-verify §7 Q2 from the architecture doc).

---

## 7. Scenario — `redis_degraded` (pool is fail-open)

**Symptom:** `llm_keypool_redis_degraded_total{op:"lease"}` increments. Log line: `KeyPool leaseKey degraded for X; using in-memory round-robin.`

**What this means:**

The Redis call to lease a key failed. The pool falls back to **in-memory round-robin across all configured keys with no rate limiting and no cooldown tracking**. This is identical to v0 single-key behavior, except spread across 5 keys. Calls still succeed; we just lose the smart routing.

**Action:**

1. Check Redis cluster health (CloudWatch / your equivalent).
2. If Redis is fine, check `RESILIENCE_V1_SHARED_SERVICES`. Workers running with this flag off do not use the Redis-backed services and would not exhibit the metric — but the API process would. Re-verify the flag on each environment.
3. While Redis is degraded: do not enable `LLM_KEY_POOL_AGGREGATE_GUARD=false`. The legacy per-provider RPM bucket is the only thing protecting the upstream during the degradation window.

---

## 8. Scenario — provider exhaustion at high rate

**Symptom:** Multiple `llm.chat` spans with `status:"error", keyPoolExhausted:true` for the same provider within a minute.

**Diagnosis:**

1. Pull the spans — they include `keyPoolSnapshot` showing exactly which keys are in which state at exhaustion time.
2. Look at the snapshot pattern:
   - `cooling: N, long_cool: 0, revoked: 0` → transient throttling. The next minute should recover. If it doesn't, escalate provider-side.
   - `long_cool: N` for OpenRouter → see §5/§6.
   - `revoked: N` for any provider → multi-key auth-fail event. Almost always means all 5 keys were committed to a public repo at once. **Rotate all keys at the provider immediately; do not delay.**

The breaker's 60s open-state will route around the provider during this window. After the keys recover, the breaker's half-open probe re-admits the provider. Total user-facing latency cost is < 60s.

---

## 9. General inspection commands

```bash
# How balanced is traffic across keys (over the last hour)?
# Look at llm_keypool_lease_total{provider="google",outcome="success"} per key_id.
# In Prometheus/Datadog:
sum by (key_id) (rate(llm_keypool_lease_total{provider="google",outcome="success"}[1h]))

# Per-key spend (tokens) over a window — the canonical "which key cost what":
SELECT key_id, provider, model, SUM(total_tokens) AS tokens
FROM llm_token_usage
WHERE created_at > now() - interval '1 day'
  AND key_id IS NOT NULL
GROUP BY key_id, provider, model
ORDER BY tokens DESC;

# Recent restores (audit trail for "did anyone override the pool today"):
sum by (provider, previous_state) (
  rate(llm_keypool_admin_restore_total[1h])
)
```

---

## 10. Procedures

### 10.1 Add a 6th key to a provider (raise pool ceiling)

The current ceiling is 5 keys per provider (slot 0 + slots 1–4). Adding a 6th requires:

1. **Code change** — bump `SLOT_COUNT` in `backend/src/modules/ai/llm/keypool/key-pool.config.ts` from `5` to `6`. Add tests covering the new slot.
2. **`.env` change** — add `{PROVIDER}_API_KEY_5=...`.
3. **Rolling restart** of API + workers (the pool reads keys at boot).

This is not an emergency procedure. Schedule for a low-traffic window.

### 10.2 Drain a key for replacement (zero-downtime rotation)

1. Identify the slot you want to replace (e.g. Gemini slot 2). Get its `key_id` from `GET /admin/llm/keys/google`.

2. Optionally force the key to `revoked` so no new leases pick it (note: there is no admin endpoint for this today; do it via Redis directly):
   ```bash
   redis-cli -u "$REDIS_URL" SET 'llm:keypool:google:abc12345:state' 'revoked'
   ```

3. Watch `llm:keypool:google:abc12345:inflight` drain to zero (`PTTL` shows ≤ 60s).

4. Edit `.env`, replace the raw value at that slot.

5. Rolling restart. New `key_id` (different SHA-256) takes the slot. Old `key_id` Redis keys auto-expire (TTLs are short).

6. Verify via `GET /admin/llm/keys/google` — confirm the new `keyId` shows up and is `available`.

### 10.3 Force-disable the pool (rollback)

```bash
# Set in environment, then rolling restart:
LLM_KEY_POOL_ENABLED=false
```

Providers fall back to single-client behavior using slot 0 (`{PROVIDER}_API_KEY`). Legacy per-provider RPM limiter resumes its primary role. **This is the canonical rollback. There is no data migration; no Redis state needs cleaning up (it expires naturally).**

---

## 11. Alert rules — paste these into your alerting tool

> Metric names follow the canonical schema. The architecture doc §4.8 named some metrics individually (`llm_keypool_daily_quota_suspected_total`, `llm_keypool_probe_failed_total`, `llm_keypool_revoked_total`) — these are realised as label values on the more general `llm_keypool_outcome_total` counter. Alert rules use `{outcome="X"}` selectors below.

| Alert                                | Expression (Prometheus-ish)                                                                                | Severity | Runbook |
|--------------------------------------|------------------------------------------------------------------------------------------------------------|----------|---------|
| `keypool_provider_exhausted`         | `llm_keypool_keys_available{provider=~"google|groq|openrouter"} == 0`                                       | P1       | §3      |
| `keypool_auth_failed`                | `increase(llm_keypool_outcome_total{outcome="auth_failed"}[5m]) > 0`                                        | P2       | §4      |
| `keypool_credits_exhausted`          | `increase(llm_keypool_outcome_total{outcome="insufficient_credits"}[5m]) > 0`                               | P2       | §5      |
| `keypool_daily_quota_suspected`      | `increase(llm_keypool_outcome_total{outcome="daily_quota_suspected"}[15m]) >= 3`                            | P3       | §6      |
| `keypool_redis_degraded`             | `increase(llm_keypool_redis_degraded_total[5m]) > 0`                                                       | P2       | §7      |
| `keypool_excess_restores`            | `increase(llm_keypool_admin_restore_total[1h]) >= 3`                                                       | P3       | §4      |
| `keypool_lease_imbalance`            | `stddev by (provider) (rate(llm_keypool_lease_total{outcome="success"}[15m])) / avg by (provider) (...) > 0.5` | P3       | §6      |

Tune thresholds to your traffic baseline before enabling.

---

## 12. References

- Architecture: `docs/explanation_only/multi-key-rotation-architecture.md`
- Service code: `backend/src/modules/ai/llm/keypool/`
- Admin controller: `backend/src/modules/admin/key-pool-admin.controller.ts`
- Error class: `LLMProviderKeysExhaustedError` in `backend/src/modules/ai/llm/errors/llm.errors.ts`
- Worker wiring: `workers/shared/src/ai-services-container.ts`
