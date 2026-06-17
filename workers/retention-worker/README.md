# retention-worker

## Purpose

Enforces ResearchX's **data-retention and deletion policy**. It permanently
removes expired or user-deleted data across all three stores — PostgreSQL, S3,
and Pinecone — in a safe, idempotent, fully-audited sequence. It exists so that
destructive deletion is centralized, ordered correctly, and recoverable from
partial failure, rather than scattered across the API.

## Responsibilities

**Owns:** consuming `retention-cleanup` jobs and, per mode, deleting the right
data and recording every run in the `RetentionCleanupRun` ledger.

Three modes:

- **`user`** — soft-delete (anonymize PII, revoke tokens, `status='deleted'`) or,
  for an already-soft-deleted user past the 30-day grace period, **hard-delete**
  (all their projects' artifacts + rows, then the user).
- **`batch`** — sweep projects older than the tier's retention window
  (free 7d / basic 180d / premium 730d; enterprise never), deleting each.
- **`project`** — delete a single project and its artifacts.

**Does NOT own:** deciding *when* to delete (the backend scheduler / account-
deletion flow enqueues jobs), or the retention windows themselves (policy).

## Inputs and Outputs

### Input — `retention-cleanup` job

Validated in-processor (`parseRetentionJobData`):

| Mode      | Fields                                                              |
| --------- | ------------------------------------------------------------------ |
| `user`    | `user_id` (string), `hard_delete` (boolean), `job_id?`             |
| `batch`   | `tier` (`free`\|`basic`\|`premium`), `batch_size?` (default 100), `dry_run?`, `job_id?` |
| `project` | `research_project_id` (string), `requested_by?`, `job_id?`         |

### Outputs

- Deleted rows (`research_projects` and cascaded children), S3 objects, and
  Pinecone vectors.
- A `RetentionCleanupRun` ledger row per subject (user/project), keyed by an
  idempotency key, tracking `phase`/`status` (`running` → `s3_deleted` →
  `vectors_deleted` → `completed`, or `skipped`/`failed`/`quarantined`).
- **Return:** a mode-specific result (counts of projects/S3 keys/vectors deleted;
  `failedProjectIds` for batch; `skipped`+`reason` when not applicable).

## Dependencies

| Dependency             | How it is used                                                              |
| ---------------------- | --------------------------------------------------------------------------- |
| **Redis / BullMQ**     | Consumes `retention-cleanup`; routes exhausted jobs to `dead-letter`.       |
| **PostgreSQL / Prisma**| Reads subjects/artifacts; deletes rows; writes the ledger.                  |
| **S3**                 | Batch object deletion (`@workers/shared/s3`; mock-FS in dev).              |
| **Pinecone**           | Vector deletion by id, with a metadata-filter fallback for orphans.        |
| `@researchx/shared`    | `dependencies`, `logger`, `metrics`, `dead-letter`, `feature-flags`, `health-server`, `s3`. |

## Configuration

| Variable                                   | Required | Default                        | Purpose                                            |
| ------------------------------------------ | -------- | ------------------------------ | -------------------------------------------------- |
| `DATABASE_URL`                             | yes      | —                              | Postgres connection.                               |
| `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT`   | yes      | `localhost:6379`               | Redis/BullMQ connection.                           |
| `S3_BUCKET_NAME` (+ AWS vars)              | prod     | —                              | S3 deletion target.                                |
| `PINECONE_API_KEY` / `PINECONE_INDEX_NAME` / `PINECONE_VECTOR_DIMENSION` | prod | — / `researchx-mrp-embeddings` / `3072` | Vector deletion. |
| `RETENTION_ALLOW_MISSING_ARTIFACT_STORE`   | no       | `false`                        | If `true`, missing S3/Pinecone config is a skip, not a hard error (prod only). |
| `RETENTION_USE_S3_MOCK_FS` / `S3_MOCK_ROOT`| no       | dev auto-detect                | Use the local filesystem S3 mock for dev deletions. |
| `RETENTION_WORKER_HEALTH_PORT`             | no       | `9107`                         | Health-check HTTP port.                            |
| `RESILIENCE_V1_DEAD_LETTER`                | no       | `false`                        | Copy exhausted-retry jobs to the dead-letter queue. |
| `LOG_LEVEL`                                | no       | `info`                         | `debug` enables debug logs.                        |

Config is loaded from the **root `.env`**.

## Error Behavior

This worker is destructive, so its safety properties are explicit:

- **Deletion ordering** — for each project: read artifact keys/ids from the DB →
  delete **S3** → delete **Pinecone** → delete the **DB row last**. Because the
  DB row (and its keys) survive until artifacts are gone, a crash at any point is
  safely re-runnable: the next attempt re-reads the keys and re-deletes
  (S3/Pinecone deletes are idempotent). Once the DB row is gone, a retry's key
  lookup returns empty and Pinecone's **metadata-filter fallback** still cleans
  any orphaned vectors.
- **Idempotency ledger** — every subject is tracked in `RetentionCleanupRun` by
  an idempotency key; re-runs upsert and advance the same row.
- **Quarantine vs. failed** — a failure *before* the DB delete (artifacts in an
  inconsistent state) marks the run **`quarantined`** for manual review; a
  failure *during* the DB delete marks it **`failed`** (safely retryable). A
  Prisma `P2025` (already gone) is a **skip**, not an error.
- **Eligibility guards** — hard-delete requires `status='deleted'`, a `deletedAt`,
  AND ≥30 days elapsed; otherwise it is skipped. Soft-delete anonymizes PII and
  revokes refresh tokens transactionally.
- **Per-project isolation (batch)** — each project is deleted in its own
  try/catch; failures are collected in `failedProjectIds` and do not abort the
  batch.
- **Missing artifact store** — in production a missing S3 bucket / Pinecone key
  throws (unless explicitly allowed); elsewhere it logs and skips that store.
- **Graceful shutdown** — guarded `SIGTERM`/`SIGINT` drains the worker and closes
  the health server, the dead-letter queue, the processor's own Prisma client,
  and the shared Redis/Prisma dependencies.

### Notes / follow-ups

- `parseRetentionJobData` uses thorough hand-rolled validation rather than a
  shared zod schema (a consistency nit; correct and well-tested).
- `RetentionArtifactCleanupError.retryable` is recorded but not yet used to gate
  DLQ vs. retry — a future enhancement.

## Running Locally

```bash
docker-compose up -d                                   # Postgres + Redis (+ LocalStack S3)

npm run dev       --workspace=workers/retention-worker
npm run build     --workspace=workers/retention-worker
npm run typecheck --workspace=workers/retention-worker
```

In dev, S3 deletions default to the local filesystem mock under
`storage/s3-mock` (no AWS needed); set `RETENTION_USE_S3_MOCK_FS=false` +
`AWS_ENDPOINT_URL` to target LocalStack.

## Test Coverage

```bash
npm run test     --workspace=workers/retention-worker
npm run test:cov --workspace=workers/retention-worker
npm run test:integration --workspace=workers/retention-worker   # Postgres; RETENTION_USE_S3_MOCK_FS=true
```

Unit tests mock Prisma, S3, and Pinecone (no DB/network). Current coverage:
**`retention.processor.ts` 100% statements/branches/functions/lines**;
**`artifact-cleanup.service.ts` 99% statements / 99% lines / 100% functions /
90% branches** (61 unit tests). `index.ts` is excluded (bootstrap). The one
uncovered branch is a defensive missing-Pinecone-client guard in the
metadata-fallback path.
