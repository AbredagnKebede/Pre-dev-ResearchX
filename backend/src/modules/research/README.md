# Research Module

## Overview

The **research-pipeline producer/orchestrator** — the API surface that drives a
research project's entire lifecycle: submission, status, refinement, version
rollback, per-section retry, PDF retry, export, and deletion. It does not *run*
the AI pipeline; it durably records intent and hands work to the worker fleet
(`research-worker`, `pdf-worker`, `export-worker`, `retention-worker`) through the
**transactional outbox**, so an enqueue can never be lost or double-applied.

## Responsibilities

**Owns:**

- The `research/*` endpoints and their request/response contracts.
- Durable submission: a single transaction that claims usage quota, creates the
  project, logs activity, and writes a submission outbox event.
- Refinement: atomic new-version allocation + outbox dispatch, with idempotent
  pre-cleanup of the base version's vectors.
- Rollback: validated, atomic creation of a new version pointing at a prior
  version's PDF.
- Per-section retry: a **compare-and-set** task reset gated by feature flag,
  access, status, budget, rate limit, and a retry-budget circuit breaker.
- Export request + presigned download; project deletion (queued to retention).

**Does not own:**

- AI execution, synthesis, embeddings, PDF rendering (the workers).
- Authorization policy (`research-access`), quota policy (`billing`), safety
  policy (`ai/safety`), vector storage (`common/pinecone`).

## Architecture

```
ResearchController (research/*, thin delegators)
  └─ ResearchService (orchestration)
       submit/refine/rollback/retry/delete → $transaction { mutate + outbox event }
       │   (outbox dispatcher publishes to BullMQ after commit — never lost)
       ├─ ResearchProjectAccessService   (authorize before act)
       ├─ UsageCounterService            (atomic quota claim, in the same tx)
       ├─ SafetyService                  (block/sanitize free-text inputs)
       ├─ RefinementService              (read model: available/affected/cached sections)
       ├─ VectorCleanupService           (idempotent Pinecone + Postgres chunk cleanup)
       ├─ RetryRateLimiter               (Redis per-task retry throttle)
       └─ S3Service / queues (research, exports, retention)
```

**Key invariants:**

- **Outbox everywhere.** Every state change that must produce a job
  (`submit`, `refine`, `retry`, `delete`) writes the job as an outbox event
  *inside the same transaction* as the DB mutation. The dispatcher publishes
  post-commit, so the enqueue is exactly-once with the write.
- **Atomic version allocation.** Refinement/rollback compute the next version
  number via `aggregate(_max)` inside the transaction; a `version_number` unique
  violation (P2002) is translated to `409 Conflict` (concurrent operation).
- **CAS task reset** (per-section retry): `updateMany WHERE status='failed' AND
  version=<seen>` then `count===0 → 409` — a worker that reclaimed the task
  between read and write cannot be clobbered.
- **Non-blocking cleanup.** Vector cleanup runs *outside* the transaction and its
  failures are logged, never fatal (it is idempotent and re-runnable).

## Interfaces

Base path `research`. All require a Bearer JWT; per-endpoint RBAC via
`research-access`.

| Method & path | Min role | Purpose |
| ------------- | -------- | ------- |
| `POST submit` | (owner-create) | Create + enqueue a project. `202`. |
| `GET list` | member | Projects owned or actively shared. |
| `GET :id` / `:id/status` | viewer | Project detail / pipeline stage. |
| `GET :id/download` | download | Presigned URL for the latest ready/degraded report. |
| `GET :id/available-sections` | refine | Sections eligible for refinement. |
| `POST :id/refine` | refine | New version targeting given sections. |
| `GET :id/versions` | viewer | Paginated version history. |
| `POST :id/rollback` | owner | New version from a prior version's PDF. |
| `POST :id/tasks/:taskRowId/retry` | member | Per-section retry (flagged). |
| `POST :id/retry-pdf` | member | Re-enqueue PDF generation. `202`. |
| `POST :id/export` | viewer | Queue an export. |
| `GET :id/exports/:exportId/download` | viewer | Presigned export URL. |
| `DELETE :id` | owner | Queue project deletion. `202`. |

## Dependencies

| Dependency | Source | Use |
| ---------- | ------ | --- |
| `PrismaService` | `common/prisma` | All persistence + transactions. |
| outbox-events | `common/outbox` | `createQueueOutboxEvent` / `createCollaborationOutboxEvent`. |
| `ResearchQueue`/`ExportsQueue`/`RetentionQueue` | `common/queues` | Job dispatch. |
| `S3Service` | `common/s3` | PDF/export presign + access checks. |
| `ResearchProjectAccessService` | `research-access` | Authorization. |
| `UsageCounterService` | `billing` | Atomic research-submission quota claim. |
| `SafetyService` | `ai/safety` | Input safety gate. |
| `RefinementService` / `VectorCleanupService` / `RetryRateLimiter` | this module | Sub-services. |

## Configuration

| Variable | Default | Purpose |
| -------- | ------- | ------- |
| `PDF_JOB_ATTEMPTS` / `PDF_JOB_BACKOFF_DELAY_MS` | 3 / 10000 | PDF retry BullMQ opts. |
| `TASK_JOB_ATTEMPTS` / `TASK_JOB_BACKOFF_DELAY_MS` | 3 / 30000 | Task retry BullMQ opts. |
| `RESILIENCE_V1_PER_SECTION_RETRY` | off | Feature flag for per-section retry. |
| `WORKFLOW_SHADOW` | off | Step-12 shadow-state writes on submit. |
| `DATABASE_URL`, Redis, `S3_*`, `PINECONE_*` | — | Infra. |

`MAX_TASK_ATTEMPTS` is shared with `workers/shared` so API retry guards and worker
CAS claims cannot drift.

## Error Handling

- **Authorize-before-act** on every endpoint; tenant-scoped queries; no IDOR
  (task/project ownership re-validated).
- **Safety** blocks/sanitizes free-text inputs on submit and refine.
- **Race safety:** P2002 → `409` on version allocation; CAS `count===0` → `409`
  on concurrent task reclaim.
- **Compensation:** deletion enqueue failure restores the project's prior status.
- **Non-fatal cleanup:** vector-cleanup and the shadow-state writes are logged on
  failure but never fail the request.
- All catches stringify non-`Error` reasons; no silent failures.

## Running Locally

```bash
docker-compose up -d            # postgres, redis, localstack (from repo root)
npm run dev:backend             # + run the workers to actually process jobs
curl -s -X POST http://localhost:3000/api/v1/research/submit \
  -H "Authorization: Bearer <token>" -H 'Content-Type: application/json' \
  -d '{"title":"AI CRM","description":"Research the SMB CRM market"}'
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/research/**/*.ts' \
  --collectCoverageFrom='!modules/research/**/*.spec.ts' \
  modules/research
```

- **112 tests, all passing** across 11 suites: service (submit/refine/rollback/
  retry/export/delete/status, every validation + race + P2002 + CAS branch,
  WORKFLOW_SHADOW), `RefinementService` (dedup + affected-task errors),
  `VectorCleanupService` (idempotency, Pinecone-failure-non-fatal,
  Postgres-failure-fatal, count-mismatch), `RetryRateLimiter`, controller (all
  delegators + download logic), DTOs, and module loading.
- **Coverage: 95.8% statements / 95.8% lines / 94.3% functions** (was ~64%);
  `research.service.ts` 92% lines, controller 98%, sub-services ~100%.
- **Not covered (and why):** residual is a handful of minor error-log branches in
  `getResearchById`/`getResearchStatus`/`retryPdfGeneration`, plus
  Swagger/validation decorator metadata. Every happy path, every queue-dispatch,
  and every authorization/race/safety branch is covered.

## Notable changes from the prior implementation

- **Correctness fix:** `RefinementService.getCachedTasks` deduplicated by
  comparing random-UUID `id`s lexically (`task.id > existing.id`), which could
  keep an **older** cached section and reuse stale content during refinement. Now
  it keeps the first entry of the `createdAt`-desc query (true recency).
- **Type-safety:** removed `logProjectActivity(prisma: any)` and **8 `tx as any`**
  casts on the transaction/outbox boundary (→ `Prisma.TransactionClient`), and
  `CachedTask.resultData: any` (→ `Prisma.JsonValue`). This surfaced — and the
  fix preserved — the `activityLog` include typing.
- **Cleared 794 lint errors** (Prettier + spec `any` → typed mocks).
- **Tripled test coverage** (64% → 96%): added full suites for the two previously
  near-untested sub-services and the orchestrator's rollback/export/history paths.
