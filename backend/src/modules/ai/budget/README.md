# AI · Budget

## Overview

Per-project **execution budget** for LLM spend (Step 10). Bounds how much a
single research project can consume across two independently-tracked counters —
`llm_calls` (round-trip count, the runaway-loop guard) and `tokens` (the cost
proxy) — using atomic Redis Lua scripts so a worker crash mid-call cannot leak
or double-charge budget.

## Responsibilities

**Owns:** the reserve → finalize/refund lifecycle, the optimistic-charge
accounting, the stale-reservation sweeper, and the typed rejection error.
**Does not own:** when to call (the agent/synthesis paths decide), the token
estimate (callers pass `amount`), or the sweeper schedule (the
`BudgetSweeperProcessor` invokes `sweepProject`).

## Architecture

Three Lua scripts run atomically against Redis:

- **`LUA_RESERVE`** — reads `used`, rejects if `used + amount > limit`, else
  optimistically charges `amount`, writes a reservation hash (`kind`, `amount`,
  `createdAt`) and sets its TTL. Charging optimistically bounds the worst-case
  over-count under concurrency to `amount` per in-flight slot.
- **`LUA_FINALIZE`** — on success, adjusts the counter by `actual - reserved`
  so the real token count replaces the estimate; on `refund`, subtracts the
  full reservation. Floors usage at 0 to survive a double-refund race with the
  sweeper. Returns `applied=false` if the reservation is gone.
- **`LUA_GET_USAGE`** — returns `{used, limit}` in one round trip for status
  endpoints.

The **sweeper** (`sweepProject`) SCANs reservation keys, and for any whose
`createdAt` is older than `reservationTtlSeconds`, issues a refund. Reservation
keys are kept alive for `2 × reservationTtlSeconds` so the sweeper still has the
`amount` metadata after the stale threshold — past that window Redis expiry
deletes the key and an un-finalized optimistic charge becomes permanent, so the
sweeper must run within the `[ttl, 2·ttl]` window.

### Key layout (per project)

```
budget:{projectId}:llm_calls            hash { used, limit }
budget:{projectId}:tokens               hash { used, limit }
budget:{projectId}:res:{reservationId}  hash { kind, amount, createdAt }
```

## Interfaces

- `reserve(projectId, kind, amount, reservationId, overrideLimit?)` →
  `ReservationResult { ok, reservationId, used, limit, rejectedKind? }`.
- `toRejectionError(projectId, result)` → `LLMBudgetExceededError`
  (`retryable = false`, so BullMQ does not retry an over-budget call).
- `finalize(projectId, kind, reservationId, actualAmount, refund)` →
  `FinalizeResult { applied, finalUsed }`.
- `getUsage(projectId, kind)` → `{ used, limit }`.
- `sweepProject(projectId)` → number of reservations refunded.
- `resetForTest(projectId)` → void (test helper).

### Contract: the limit is sticky

The first reservation for a `project + kind` fixes the effective limit in the
counter hash; subsequent `overrideLimit` values are **ignored**. This matches a
set-once-per-project budget — callers that need to change a limit must reset the
counter first. `getUsage` reports the would-be effective limit (soft default
floored by any hard cap) before the first reservation so status reads agree with
`reserve`.

## Dependencies

`ioredis` (`Redis` client), `@nestjs/common` (`Logger`), and
`LLMBudgetExceededError` from `../llm/errors`. The optional `BudgetMetricsSink`
records reserve/finalize/sweep counters and a `budget_used` gauge.

## Configuration

Constructor `BudgetServiceOptions`:

- `redis` (required), `defaultLimits` (required `{ llm_calls, tokens }`).
- `hardLimits?` — per-kind ceiling that floors the soft/override limit.
- `reservationTtlSeconds?` — default `600` (covers worst-case Gemini latency);
  also drives the sweeper's stale threshold.
- `metrics?` — observability sink.

## Error Handling

`reserve` never throws on a cap hit — it returns `ok=false`; the caller converts
via `toRejectionError` to a non-retryable error. Lua return tuples are
destructured defensively: an unexpected shape yields `ok=false` / `applied=false`
(fail-closed for reservations). The finalize floor-at-0 and the sweeper's
`createdAt`/metadata guards prevent negative or spurious refunds.

## Running Locally

Pure service over Redis. Run `docker-compose up -d redis`, construct with a real
`Redis`, or exercise via the unit tests (which use a Lua-faithful fake Redis — no
container needed).

## Test Coverage

```bash
npx jest --coverage --collectCoverageFrom='modules/ai/budget/**/*.ts' \
  --collectCoverageFrom='!modules/ai/budget/**/*.spec.ts' modules/ai/budget
```

- **18 tests; 100% lines, 100% functions, ~84% branches.** Covers grant/reject,
  hard-limit flooring, the rejection error shape, refund/commit/over-commit,
  missing-reservation, the double-refund floor, sweeper active-vs-stale and the
  colon-in-id recovery path, the missing-metadata guard, `getUsage` defaults +
  hard-limit fallback, the sticky-limit contract, and `resetForTest`.
- The uncovered branches are defensive `??` fallbacks (default TTL, default
  rejection kind, non-finite `createdAt`, the `refunded++` false arm) — above
  the 80% floor with no critical path uncovered.

## Changes from prior implementation

- **`sweepProject` id recovery:** replaced `key.split(':').pop()` with
  prefix-stripping so reservation IDs containing `:` round-trip to the exact key
  `finalize` must target — previously such IDs orphaned the optimistic charge.
- **`getUsage` hard-limit fallback:** before the first reservation it now reports
  the effective limit (soft floored by hard) via a new `effectiveDefaultLimit`
  helper, instead of the raw soft default.
- Added tests for sticky-limit, colon-in-id sweep, missing-metadata guard,
  hard-limit `getUsage`, and `resetForTest`; cleaned spec lint.
