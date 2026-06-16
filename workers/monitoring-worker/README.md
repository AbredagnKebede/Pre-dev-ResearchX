# monitoring-worker

## Purpose

Runs **live market monitoring** for research projects. On a schedule it scrapes a
project's monitoring targets (competitor websites, news keywords, regulatory
jurisdictions), detects meaningful changes, and raises deduplicated
`MonitoringAlert`s — delivering in-app notifications and threshold-gated emails —
then schedules the next run. It isolates untrusted web scraping (and its SSRF/
resource risks) behind a queue and a hardened URL-safety layer.

## Responsibilities

**Owns:**

- Consuming `monitoring-scrape` jobs.
- Loading the monitoring config + its enabled `monitoring_targets`.
- Scraping each target (Cheerio for static HTML, Playwright fallback for JS-heavy
  sites) behind SSRF protections.
- Change detection (content-hash) and fingerprint-deduplicated alert creation.
- In-app notifications + threshold-gated alert emails (enqueued, not sent here).
- Per-target success/failure state tracking.
- Self-scheduling the next scrape per the config's frequency.

**Does NOT own:** email rendering/sending (`email-worker`), weekly roll-ups
(`digest-worker`), or the monitoring config/target CRUD (the backend).

## Inputs and Outputs

### Input — `monitoring-scrape` job

Validated by `MonitoringScrapeJobPayloadSchema` (`@workers/shared`):

| Field                | Type | Notes                                  |
| -------------------- | ---- | -------------------------------------- |
| `researchProjectId`  | uuid | Must match the config's project.       |
| `monitoringConfigId` | uuid | Config whose targets to scrape.        |

### Outputs

- `monitoring_alerts` rows (fingerprint-unique; duplicates suppressed).
- `notifications` rows (`type='monitoring_alert'`).
- `notifications-email` jobs (`monitoring_alert`) when the severity passes the
  config threshold.
- Updated `monitoring_targets` (last scrape/success/failure, content hash, failure count).
- A delayed follow-up `monitoring-scrape` job (per frequency).
- **Return:** `{ alertsGenerated, emailsQueued, targetsAttempted, targetsSucceeded, targetsFailed }`.

## Dependencies

| Dependency             | How it is used                                                          |
| ---------------------- | ---------------------------------------------------------------------- |
| **Redis / BullMQ**     | Consumes `monitoring-scrape`; produces `notifications-email` + the next `monitoring-scrape`; routes exhausted jobs to `dead-letter`. |
| **PostgreSQL / Prisma**| Reads config/targets; writes alerts/notifications/target-state.        |
| **Cheerio / Playwright** | Static + dynamic scraping (Playwright launched per scrape, closed in `finally`). |
| `UrlSafetyService`     | SSRF defense (see Security).                                           |
| `@researchx/shared`    | `redis`, `logger`, `metrics`, `dead-letter`, `feature-flags`, `worker-failure-listener`, job schemas. |

## Configuration

| Variable                                 | Required | Default          | Purpose                              |
| ---------------------------------------- | -------- | ---------------- | ------------------------------------ |
| `DATABASE_URL`                           | yes      | —                | Postgres connection.                 |
| `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT` | yes      | `localhost:6379` | Redis/BullMQ connection.             |
| `RESILIENCE_V1_DEAD_LETTER`              | no       | `false`          | Copy exhausted-retry jobs to the dead-letter queue. |
| `LOG_LEVEL`                              | no       | `info`           | `debug` enables debug logs.          |

Playwright's Chromium must be installed in the runtime image. Config is loaded
from the **root `.env`**.

## Error Behavior

- **Validation / mismatch** — malformed payloads, a missing/disabled config, or a
  payload/config project mismatch are rejected (skip metric or throw).
- **Per-target isolation** — each target is scraped in its own try/catch; one
  target's failure is recorded (`markTargetFailure`, failure counter, metric, log)
  and does not abort the others. The job only fails if **every** attempted target
  fails (so BullMQ retries a wholesale outage).
- **Idempotency** — alerts are deduplicated by a deterministic `fingerprint`
  (unique constraint; a duplicate is treated as "already seen", not an error).
- **Graceful shutdown** — guarded `SIGTERM`/`SIGINT` drains the in-flight scrape,
  then closes the worker, the processor's default resources (Prisma + email/
  monitoring queues), the dead-letter queue, and the Redis connection.

### Security (SSRF)

Target URLs are user-supplied, so all scraping goes through `UrlSafetyService`:

- HTTPS-only; max URL length; blocked hostnames (`localhost`, `0.0.0.0`, `::1`, …).
- DNS resolution with rejection of private/reserved IP ranges (IPv4 + IPv6).
- **Cheerio path**: `redirect: 'error'` (no redirect following) + 2 MB response cap.
- **Playwright path**: `page.goto` follows redirects by default, so a `page.route`
  interceptor **re-validates every main-frame navigation (including each redirect
  hop)** through `UrlSafetyService` and aborts unsafe hops — closing the
  redirect-to-internal SSRF that the Cheerio path already blocks.

**Known residual / follow-ups:**

- **DNS rebinding (TOCTOU):** the resolved IP is validated, but `fetch`/`goto`
  re-resolve at request time and could land on a different (private) IP. Full
  mitigation requires pinning the validated IP at connect time — not yet done.
- **Duplicate scrape chains:** `scheduleNextScrapeIfEnabled` uses a `Date.now()`
  jobId, so a success-then-retry (crash before ack) can spawn a second
  self-rescheduling chain. The robust fix (BullMQ repeatable jobs, or a
  deterministic period-bucketed jobId) is an architectural change pending a
  decision.
- News/regulatory RSS fetches hit a fixed, trusted host (`news.google.com`)
  without a body-size cap (low risk: host is not user-controlled).

## Running Locally

```bash
docker-compose up -d                                  # Postgres + Redis
npx playwright install chromium                       # once, for the browser path

npm run dev       --workspace=workers/monitoring-worker
npm run build     --workspace=workers/monitoring-worker
npm run typecheck --workspace=workers/monitoring-worker
```

## Test Coverage

```bash
npm run test     --workspace=workers/monitoring-worker
npm run test:cov --workspace=workers/monitoring-worker
npm run test:integration --workspace=workers/monitoring-worker   # requires Postgres
```

Unit tests mock Prisma, the scraper, queues, Playwright, and `fetch` (no DB/
network/browser). Current coverage: **98.7% statements / 99.1% lines / 97.1%
functions / 91.1% branches** across the processor and services (58 tests).
`index.ts` is excluded (bootstrap). The remaining uncovered branches are
defensive DNS-empty and RSS-parse edge paths.
