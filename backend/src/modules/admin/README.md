# Admin Module

## Overview

Operator/runbook surfaces for platform staff — **not** end users. Two
capabilities:

1. **Dead-letter queue (DLQ) operations** — list, inspect, and **replay** jobs
   that exhausted their retries and were parked in the DLQ.
2. **LLM key-pool operations** — inspect the multi-provider API-key rotation pool
   and **restore** a cooled/revoked key to `available`.

These exist so on-call engineers can recover failed work and intervene in
key-pool state without a redeploy or manual Redis surgery.

## Responsibilities

**Owns:**

- The `admin/dead-letter` and `admin/llm/keys` HTTP surfaces.
- **Admin authorization** (`AdminGuard`) — an explicit operator allowlist.
- Safe DLQ replay: queue-specific routing, replay eligibility, budget/entitlement
  enforcement, optimistic-locked task-state reset, and transactional re-enqueue
  via the outbox.

**Does not own:**

- The DLQ itself or the source queues (owned by `common/queues` + the workers).
- Key-pool state/rotation logic (owned by `ai/llm/keypool`; this module only
  exposes read + restore).
- Authentication (delegates to `JwtAuthGuard`) or the outbox dispatcher that
  actually publishes the re-enqueued job (`common/outbox`).

## Architecture

```
DeadLetterController  ─ @UseGuards(JwtAuthGuard, AdminGuard) ─┐
KeyPoolAdminController ─ @UseGuards(JwtAuthGuard, AdminGuard) ─┤
                                                              │
AdminGuard  ── ADMIN_USER_IDS allowlist (fail-closed)         │
                                                              │
DeadLetterService                                             │
  list / inspect ── BullMQ DeadLetterQueue                    │
  replay:                                                     │
    inspect → route via REPLAY_QUEUE_CONFIG → eligibility     │
    → enforceReplaySafety (budget/entitlement/task-state)     │
    → $transaction { prepareTaskReplay (optimistic lock)      │
                     + createQueueOutboxEvent }               │
LLMKeyPoolService (from ai/llm, shared singleton) ────────────┘
```

- `dead-letter.service.ts` — the substantive logic: `REPLAY_QUEUE_CONFIG` maps
  each source queue to its job name, aggregate type, and whether it consumes LLM
  budget. Replay never deletes the DLQ entry (it stays as an audit record) and a
  failed replay re-enters the DLQ, so work is never silently lost.
- `prepareTaskReplay` resets a failed `ResearchTask` to `pending` with an
  optimistic `version` check; a concurrent change makes the `updateMany` affect
  0 rows → `ConflictException`, preventing double-processing.
- `guards/admin.guard.ts` — parses `ADMIN_USER_IDS` once at construction; denies
  if the caller's id is absent (and if the list is empty, denies everyone).

## Interfaces

All routes require a Bearer JWT **and** admin membership; non-admins get `403`.

### Dead-letter (`admin/dead-letter`)

| Method & path | Description | Notes |
| ------------- | ----------- | ----- |
| `GET /` | List entries (`offset`, `limit`). | `limit` clamped to ≤100. Returns `{ entries: DeadLetterSummary[], total }`. |
| `GET /:id` | Inspect one entry. | Returns `DeadLetterDetail` (full payload + stack). `404` if missing. |
| `POST /:id/replay` | Replay to source queue. | `200` `ReplayResult`. Errors below. |

`replay` errors: `400` unsupported queue / non-object payload / missing project
id / not-replayable / retry budget exhausted; `403` budget or entitlement
blocked; `404` entry/task/project missing; `409` task state changed concurrently.

### Key pool (`admin/llm/keys`)

| Method & path | Description |
| ------------- | ----------- |
| `GET /` | Aggregate `{ poolEnabled, providers[] }` across google/groq/openrouter. |
| `GET /:provider` | One provider's snapshot + key detail. `400` unknown provider. |
| `POST /:provider/:keyId/restore` | Force a key to `available`. `400` unknown provider, `404` unknown key. |

## Dependencies

| Dependency          | Source                | Use                                              |
| ------------------- | --------------------- | ------------------------------------------------ |
| `DeadLetterQueue`   | `common/queues`       | Read DLQ jobs (BullMQ).                          |
| `PrismaService`     | `common/prisma`       | Task/project budget reads; transactional task reset + outbox write. |
| outbox-events       | `common/outbox`       | `createQueueOutboxEvent` / `buildQueueOutboxPayload` — durable re-enqueue. |
| task-attempts cfg   | `common/retry`        | `getMaxTaskAttempts()` replay ceiling.           |
| agent-entitlements  | `ai/entitlements`     | `assertAgentAccess` — tier may not replay a gated agent. |
| `LLMKeyPoolService` | `ai/llm/keypool`      | Key-pool snapshot/detail/restore (shared singleton via `LLMModule`). |
| `JwtAuthGuard`      | `auth`                | Authentication.                                  |

## Configuration

| Variable          | Type   | Default | Required | Purpose                                                        |
| ----------------- | ------ | ------- | -------- | -------------------------------------------------------------- |
| `ADMIN_USER_IDS`  | string (CSV) | — | Yes (to use admin endpoints) | Allowlist of operator user IDs. Empty/unset ⇒ all admin endpoints deny. Parsed at startup; change requires restart. |
| `DATABASE_URL`    | string | — | Yes | Prisma. |
| Redis (`REDIS_URL`/host+port) | — | — | Yes | DLQ + key pool. |
| `JWT_*`           | — | — | Yes | Authentication. |

Replay tunables are compile-time constants in `dead-letter.service.ts`
(`REPLAY_ATTEMPTS = 3`, `REPLAY_BACKOFF_MS = 30_000`, `MAX_TASK_ATTEMPTS`).

## Error Handling

- **Authorization fails closed:** `AdminGuard` throws `403` for non-allowlisted,
  unauthenticated, non-string-id, or (globally) empty-allowlist requests, and
  logs a startup warning when the allowlist is empty.
- **Replay is safety-gated before any state change:** unsupported queue,
  ineligible entry, malformed payload, missing project id, exhausted retry
  budget, exceeded LLM budget, and revoked agent entitlement are all rejected
  *before* the transaction.
- **No silent loss:** the DLQ entry is retained on replay (audit), and a failed
  replay re-enters the DLQ.
- **Concurrency-safe task reset:** optimistic `version` check; a racing change
  yields `409` instead of a double-run.
- **Key restore:** "not found" from the pool maps to `404`; any other error
  (e.g. Redis down) propagates unchanged rather than masquerading as `404`.

## Running Locally

```bash
docker-compose up -d            # postgres, redis (from repo root)
ADMIN_USER_IDS=<your-user-id> npm run dev:backend

curl -s "http://localhost:3000/api/v1/admin/dead-letter?limit=20" \
  -H "Authorization: Bearer <admin-token>"
curl -s -X POST "http://localhost:3000/api/v1/admin/dead-letter/<dlqJobId>/replay" \
  -H "Authorization: Bearer <admin-token>"
curl -s "http://localhost:3000/api/v1/admin/llm/keys" \
  -H "Authorization: Bearer <admin-token>"
```

Without your id in `ADMIN_USER_IDS` every call returns `403` (by design).

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/admin/**/*.ts' \
  --collectCoverageFrom='!modules/admin/**/*.spec.ts' \
  modules/admin
```

- **50 tests, all passing**: `DeadLetterService` (list/inspect defaults, every
  replay rejection path, budget/entitlement/task-state branches, optimistic-lock
  conflict, outbox write), `DeadLetterController` (delegation, limit clamp, guard
  order, `200`), `KeyPoolAdminController` (fan-out, unknown provider, restore
  success + 404 mapping for `Error` and non-`Error`), `AdminGuard` (allow, deny,
  unauthenticated, empty allowlist, non-string id), and module loading.
- **Coverage: 100% statements / 100% functions / 100% lines** for every file.
- **Not covered (and why):** residual *branch* gaps are non-logic only — Swagger
  `@ApiResponse`/`@ApiQuery` decorator-metadata option objects on the controllers
  and the Nest DI constructor (`/* istanbul ignore next */`). Every executable
  logic branch is covered.

## Notable changes from the prior implementation

- **Closed a privilege-escalation hole:** both controllers were guarded by
  `JwtAuthGuard` only, so any authenticated user could replay jobs and
  manipulate the shared key pool. Added `AdminGuard` (`ADMIN_USER_IDS` allowlist)
  after `JwtAuthGuard` on both. *Interface deviation:* non-admins now receive
  `403` where they previously had full access — an intentional, security-driven
  break.
- **Removed `as any`** from the transaction boundary (`tx`/`prepareTaskReplay`
  now typed `Prisma.TransactionClient`) and from all specs (`no-explicit-any` is
  an error rule).
- **Cleared all lint/format errors** (147 → 0) and added `DeadLetterController`,
  `AdminGuard`, and module test suites (previously untested).
