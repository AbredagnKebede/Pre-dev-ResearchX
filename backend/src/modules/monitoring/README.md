# Monitoring Module

## Overview

Manages **continuous competitive monitoring** for a research project. An operator
with edit rights configures what to watch — competitor URLs, news keywords, and
regulatory jurisdictions — plus alert severity thresholds and a scrape frequency.
The module persists that configuration, schedules background scrape jobs, and
serves the resulting alerts. It exists so a project's intelligence stays current
after the initial report is generated, surfacing changes as actionable alerts.

## Responsibilities

**Owns:**

- The `research/:id/monitoring` endpoints (enable, update prefs, get prefs,
  disable, list alerts, mark alert read).
- Configuration persistence: `MonitoringConfig` + the derived, normalized
  `MonitoringTarget` rows (`syncTargets` reconciles current vs. stale targets).
- Input sanitization (trim/dedupe/URL-normalize) and the post-normalization
  uniqueness invariant.
- Scheduling: enqueue a `scrape-monitoring` job and cancel stale queued jobs so a
  re-config never leaves duplicate scrapes pending.
- Tier gating (monitoring is Premium+).

**Does not own:**

- The actual scraping/alert generation (owned by `monitoring-worker`).
- Authentication / role resolution (delegates to `JwtAuthGuard` + `RbacService`).
- Tier/limit policy (delegates to `BillingService`).

## Architecture

```
MonitoringController (research/:id/monitoring, JwtAuthGuard)
  └─ MonitoringService
       mutations (enable/update/disable): checkMinimumRole('editor')
       reads (prefs/alerts/markRead):     checkMinimumRole('viewer')
       enable/update:
         tier gate → sanitizeConfig → buildTargetInputs
         → $transaction { upsert MonitoringConfig + syncTargets }
         → removeQueuedMonitoringJobs → enqueueMonitoringScrape
```

Key private helpers: `sanitizeConfig` (trim/dedupe/default), `buildTargetInputs`
(+ `normalizeUrl`), `syncTargets` (disable-stale + upsert-current with a unique
guard), `removeQueuedMonitoringJobs` (cancel before re-enqueue),
`enqueueMonitoringScrape`, `getProjectOrThrow`.

## Interfaces

All routes under `research/:id/monitoring`, Bearer JWT required.

| Method & path | Min role | Body / Query | Response |
| ------------- | -------- | ------------ | -------- |
| `GET preferences` | viewer | — | `MonitoringConfigResponseDto` (404 if not enabled) |
| `POST enable` | editor | `MonitoringConfigDto` | `MonitoringConfigResponseDto` |
| `PUT preferences` | editor | `UpdateMonitoringPreferencesDto` | `MonitoringConfigResponseDto` (404 if not enabled) |
| `DELETE disable` | editor | — | `{ success: true }` |
| `GET alerts` | viewer | `MonitoringAlertsQueryDto` (page, limit, severity, isRead) | `PaginatedAlertsDto` |
| `PUT alerts/:alertId/read` | viewer | — | `{ success: true }` |

**`MonitoringConfigDto`:** `competitors` (≤25 https URLs), `keywords` (≤50,
≤120 chars, trimmed/deduped), `regulatory_jurisdictions` (≤25), `alert_thresholds`
(low/medium/high/critical booleans), `frequency` (daily/weekly/monthly). At least
one target is required.

**Outbound queue message:** `monitoringQueue.add('scrape-monitoring',
{ researchProjectId, monitoringConfigId }, { jobId, delay })`.

## Dependencies

| Dependency        | Source            | Use                                          |
| ----------------- | ----------------- | -------------------------------------------- |
| `RbacService`     | `collaboration`   | Minimum-role authorization.                  |
| `BillingService`  | `billing`         | Tier limits (`limits.monitoring`).           |
| `MonitoringQueue` | `common/queues`   | Enqueue/cancel scrape jobs.                  |
| `PrismaService`   | `common/prisma`   | Config/target/alert/project persistence.     |
| `JwtAuthGuard`    | `auth`            | Authentication.                              |

## Configuration

No environment variables read directly. Limits are DTO constants (`ArrayMaxSize`
25/50/25, `MaxLength` 120). Transitive: `DATABASE_URL`, Redis (queue + billing),
`JWT_*`. Tier eligibility comes from `BillingService`.

## Error Handling

- **Authorize before act:** every method calls `checkMinimumRole` first (`editor`
  for mutations, `viewer` for reads) — throws `ForbiddenException` on failure.
- **Tier gate:** non-Premium owners get `ForbiddenException` on enable/update.
- **Missing project/config:** `NotFoundException`.
- **No targets / duplicate-after-normalization:** `BadRequestException` before
  any write or enqueue.
- **Alert IDOR guard:** `markAlertAsRead` re-checks
  `alert.researchProjectId === researchProjectId`, so an alert id from another
  project yields `NotFound`.
- **No duplicate scrapes:** stale queued jobs for the project are removed before a
  new one is enqueued.
- Config writes + target reconciliation run in a single `$transaction` (atomic).

## Running Locally

```bash
docker-compose up -d            # postgres, redis (from repo root)
npm run dev:backend

curl -s -X POST http://localhost:3000/api/v1/research/<projectId>/monitoring/enable \
  -H "Authorization: Bearer <token>" -H 'Content-Type: application/json' \
  -d '{"competitors":["https://competitor.example.com"],"keywords":["pricing"],"regulatory_jurisdictions":[],"alert_thresholds":{"high":true},"frequency":"daily"}'

curl -s "http://localhost:3000/api/v1/research/<projectId>/monitoring/alerts?page=1&limit=20&severity=high" \
  -H "Authorization: Bearer <token>"
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/monitoring/**/*.ts' \
  --collectCoverageFrom='!modules/monitoring/**/*.spec.ts' \
  modules/monitoring
```

- **39 tests, all passing**: service (enable/update/disable/get/alerts/markRead,
  tier gate, missing project/config, empty/duplicate targets, URL normalization,
  stale-job cancellation, `syncTargets` reconciliation), controller (all six
  handlers + success envelopes + guard), DTO (keyword/jurisdiction `@Transform`
  trimming for both config and update DTOs, `isRead` boolean coercion, query
  defaults, https-only validation), and module loading. Includes the pre-existing
  migration spec.
- **Coverage:** service/controller/module **100% lines**; DTO **96% lines**.
- **Not covered (and why):** residual gaps are non-logic only — Swagger/
  class-validator decorator-metadata option objects on DTO property declarations
  and the Nest DI constructor (`/* istanbul ignore next */`). Every executable
  logic branch is covered.

## Notable changes from the prior implementation

- **Removed source `any`:** `getAlerts` filter is now
  `Prisma.MonitoringAlertWhereInput`; `syncTargets`' `tx` is
  `Prisma.TransactionClient` (was `any`, failing `no-explicit-any`).
- **Cleared all lint/format errors** (107 → 0), including `as any` in the specs.
- **Filled test gaps:** added controller handler coverage (disable/getAlerts/
  markRead/guard), DTO transform/coercion coverage, and a module spec
  (previously these files were 0–80% covered).
- No behavior or HTTP-contract changes.
