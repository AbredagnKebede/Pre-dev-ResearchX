# digest-worker

## Purpose

Generates **weekly monitoring digests**. Once a week it gathers each user's
recent monitoring alerts and enqueues one summary email per user. It exists so
that users who don't log in still receive a periodic roll-up of what their
market-monitoring configurations surfaced, without the API or the monitoring
worker having to own email fan-out logic.

## Responsibilities

**Owns:**

- Consuming `digests-weekly` jobs.
- Selecting eligible alerts for the trailing 7-day window (alerts that are
  **unread** OR of **`high`/`critical`** severity).
- Grouping alerts by **project owner** and building a per-project summary.
- Enqueuing one `weekly_digest` email job per owner onto `notifications-email`,
  keyed for idempotency.

**Does NOT own:**

- **Scheduling.** The cadence is owned by the backend
  `DigestSchedulerService` (BullMQ repeatable job, `0 9 * * 1` UTC). This worker
  only reacts to jobs that already exist on the queue.
- **Email rendering or delivery.** The `weekly_digest` template and SMTP send
  live in `email-worker`. This worker produces the payload only.
- **Alert creation.** Alerts are written by `monitoring-worker`.

## Inputs and Outputs

### Input — `digests-weekly` job

Validated by `WeeklyDigestJobPayloadSchema` (`workers/shared`):

| Field            | Type                  | Notes                                                              |
| ---------------- | --------------------- | ------------------------------------------------------------------ |
| `userId`         | uuid \| null \| omit  | When set, scope to that user. `null`/omitted = **all users** (the production path). |
| `job_id`         | string?               | Optional.                                                          |
| `correlation_id` | uuid?                 | Optional trace correlation.                                        |
| `traceparent`    | string?               | Optional W3C trace header.                                         |

The production scheduler enqueues `{ userId: null }`, so the all-users path is
the primary one.

### Output — `notifications-email` job (`send-email`)

Validated by `EmailJobPayloadSchema`. One per owner:

```jsonc
{
  "type": "weekly_digest",
  "userId": "<owner uuid>",
  "email": "<owner email>",
  "idempotencyKey": "weekly-digest-<ownerId>-<YYYY-MM-DD window start, UTC>",
  "data": {
    "userId": "<owner uuid>",
    "alertCount": 12,
    "dateRange": "2026-05-10 - 2026-05-17",      // UTC YYYY-MM-DD, deterministic
    "projectSummaries": [
      {
        "projectTitle": "…", "projectId": "…",
        "totalAlerts": 5, "unreadCount": 3, "criticalCount": 1,
        "alerts": [ { "title": "…", "severity": "high", "type": "news", "createdAt": "…" } ] // ≤10
      }
    ]
  }
}
```

**Idempotency contract (must not be violated):** the email `jobId` is
`weekly-digest-<ownerId>-<windowStartUTCDate>`. BullMQ dedupes on this id, so a
given owner receives **at most one digest per UTC window-start date**. The
scheduler must therefore fire **at most once per UTC day**; firing more often
within the same day is safely deduped, but a schedule that drifts across UTC
midnight could produce a second digest for the same logical week.

### Return value

`{ usersProcessed: number, emailsQueued: number }` on success. Throws on
transient failure (see Error Behavior).

## Dependencies

| Dependency             | How it is used                                                                    |
| ---------------------- | --------------------------------------------------------------------------------- |
| **Redis / BullMQ**     | Consumes `digests-weekly`; produces `notifications-email`; routes to `dead-letter`. |
| **PostgreSQL / Prisma**| Reads `research_projects` (owner scoping) and `monitoring_alerts` (+ owner relation). |
| `@researchx/shared`    | `redis`, `logger`, `metrics`, `dead-letter`, `feature-flags`, `worker-failure-listener`, job schemas. |
| `email-worker`         | Downstream consumer of the produced `weekly_digest` payload.                      |

## Configuration

| Variable                       | Required | Default     | Purpose                                                                 |
| ------------------------------ | -------- | ----------- | ----------------------------------------------------------------------- |
| `REDIS_URL`                    | one of   | —           | Full Redis connection string. If unset, falls back to host/port below.  |
| `REDIS_HOST` / `REDIS_PORT`    | one of   | `localhost`/`6379` | Used when `REDIS_URL` is absent.                                 |
| `REDIS_PASSWORD` / `BULLMQ_REDIS_PASSWORD` | no | — | Redis auth when required.                                                |
| `DATABASE_URL`                 | yes      | —           | Postgres connection for Prisma.                                         |
| `DIGEST_MAX_ALERTS`            | no       | `10000`     | Per-run cap on alerts loaded into memory (see Error Behavior).          |
| `RESILIENCE_V1_DEAD_LETTER`    | no       | `false`     | When true, exhausted-retry jobs are copied into the dead-letter queue.  |
| `LOG_LEVEL`                    | no       | `info`      | `debug` enables debug logs.                                             |

Config is loaded from the **root `.env`**; do not create a per-worker `.env`.

## Error Behavior

- **Payload validation** — a malformed job payload fails `WeeklyDigestJobPayloadSchema`
  before any query runs; the job fails fast and (after retries) dead-letters.
- **Per-owner isolation** — each owner is processed independently. One owner's
  failure never aborts the others:
  - **Permanent data errors** (invalid owner email → `ZodError`; missing project
    relation) are **skipped** — a retry cannot fix them. Surfaced via the
    `weekly_digest_owner_skipped_total` counter and a `warn` log; the run does
    not fail because of them.
  - **Transient errors** (e.g. a failed `emailQueue.add`) are counted
    (`weekly_digest_email_failed_total`), and at the end of the run the job
    **throws** so BullMQ retries it. Retries are safe because each owner's email
    `jobId` dedupes already-enqueued owners — no double-send.
- **Alert cap / observable degradation** — to bound memory on the all-users
  path, the alert query is capped at `DIGEST_MAX_ALERTS` with a deterministic
  order. If the cap is hit, `weekly_digest_alerts_truncated_total` is incremented
  and a `warn` is logged — degradation is **never silent**. Removing the cap
  entirely would require a `monitoring_alerts(created_at)` index plus per-owner
  batching (a schema migration — not yet done).
- **Graceful shutdown** — `SIGTERM`/`SIGINT` stops job intake, lets the in-flight
  job finish, then closes the worker, Prisma client, email queue, and Redis
  connection.
- **Dead-letter** — when `RESILIENCE_V1_DEAD_LETTER=true`, a job that exhausts
  its retries is copied to the `dead-letter` queue with full provenance.

### Metrics emitted

`weekly_digest_runs_total`, `weekly_digest_emails_queued_total`,
`weekly_digest_owner_skipped_total`, `weekly_digest_email_failed_total`,
`weekly_digest_alerts_truncated_total`. None carry per-user labels (cardinality
is intentionally bounded).

## Running Locally

```bash
# From repo root: bring up Postgres + Redis
docker-compose up -d

# Run the worker (loads root .env)
npm run dev --workspace=workers/digest-worker

# Build / typecheck
npm run build     --workspace=workers/digest-worker
npm run typecheck --workspace=workers/digest-worker
npm run lint      --workspace=workers/digest-worker
```

To exercise it end-to-end, enqueue a `digests-weekly` job (or let the backend
scheduler do it) and watch a `weekly_digest` email job appear on
`notifications-email`.

## Test Coverage

```bash
# Unit tests (mocked Prisma + queue)
npm run test     --workspace=workers/digest-worker
npm run test:cov --workspace=workers/digest-worker

# Integration test (requires Postgres; uses real Prisma query shape)
npm run test:integration --workspace=workers/digest-worker
# Set ALLOW_INTEGRATION_SKIP=true to skip when Postgres is unavailable.
```

Current unit coverage for `digest.processor.ts`: **100% statements / 100% lines /
100% functions / 96.15% branches** (the only uncovered branch is the
`istanbul`-ignored teardown of the lazily-created production clients in
`closeDefaultDeps`). All 14 tests pass.
