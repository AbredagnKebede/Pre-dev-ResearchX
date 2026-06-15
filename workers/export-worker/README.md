# export-worker

## Purpose

Generates **downloadable exports** of a completed research report in `docx`,
`md`, or `html`. It exists so the API can offer report downloads in office/web
formats without doing CPU-bound rendering (DOCX packaging, markdown→HTML) on the
request path — the work is pushed to a queue and this worker performs it
asynchronously, then records a downloadable `Attachment`.

## Responsibilities

**Owns:**

- Consuming `exports-generation` jobs.
- Loading the target `ReportVersion` (must be `ready`) and its project.
- Aggregating every **completed** research task's markdown into one document.
- Rendering that document to the requested format (`docx` / `md` / `html`).
- Uploading the artifact to S3 at a deterministic key.
- Recording/refreshing an `Attachment(kind='export', status='completed')` row.

**Does NOT own:**

- **Enqueuing exports.** The backend `research.service.ts` creates the job
  (`POST /research/{id}/export`).
- **Download URLs.** The backend issues presigned S3 URLs
  (`getExportDownloadUrl`); this worker only writes the object + attachment row.
- **PDF generation** — that is `pdf-worker`.

## Inputs and Outputs

### Input — `exports-generation` job (`generate-export`)

Validated by `ExportJobPayloadSchema` (`@workers/shared`):

| Field                 | Type                  | Notes                          |
| --------------------- | --------------------- | ------------------------------ |
| `research_project_id` | uuid                  | Project being exported.        |
| `report_version_id`   | uuid                  | Must resolve to a `ready` version. |
| `format`              | `docx` \| `md` \| `html` | Output format.              |
| `requested_by`        | uuid                  | Stored as `Attachment.uploadedBy`. |
| `export_id`           | uuid                  | Idempotency key + `Attachment.id`. |
| `job_id` / `correlation_id` / `traceparent` | optional | Tracing/metadata. |

A malformed payload is rejected by the schema **before** any DB/S3 work.

### Output — S3 object + `Attachment` row

- **S3 key:** `exports/{research_project_id}/{export_id}.{ext}`.
- **Attachment:** `id = export_id`, `kind = 'export'`, `status = 'completed'`,
  with `fileName`, `contentType`, `sizeBytes`, `s3Key`.

### Return value

```jsonc
{ "research_project_id", "report_version_id", "export_id", "attachment_id", "format", "status": "completed" }
```

## Dependencies

| Dependency             | How it is used                                                        |
| ---------------------- | --------------------------------------------------------------------- |
| **Redis / BullMQ**     | Consumes `exports-generation`; routes exhausted jobs to `dead-letter`. |
| **PostgreSQL / Prisma**| Reads `report_versions` (+ project) and `research_tasks`; upserts `attachments`. |
| **S3**                 | Stores the rendered artifact (`@workers/shared/s3`; LocalStack in dev). |
| `docx`                 | DOCX packaging.                                                       |
| `marked`               | markdown→HTML for the HTML export.                                    |
| `@researchx/shared`    | `redis`, `logger`, `s3`, `dead-letter`, `feature-flags`, `worker-failure-listener`, job schema. |

## Configuration

| Variable                         | Required | Default                  | Purpose                              |
| -------------------------------- | -------- | ------------------------ | ------------------------------------ |
| `DATABASE_URL`                   | yes      | —                        | Postgres connection.                 |
| `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT` | yes | `localhost:6379`     | Redis/BullMQ connection.             |
| `REDIS_PASSWORD` / `BULLMQ_REDIS_PASSWORD` | no | —                  | Redis auth.                          |
| `S3_BUCKET_NAME` (or `AWS_S3_BUCKET`/`S3_BUCKET`/`BUCKET_NAME`) | no | `researchx-dev-documents` | Target bucket.        |
| `AWS_ENDPOINT_URL`               | no       | —                        | Set for LocalStack S3 in dev.        |
| `AWS_REGION`                     | no       | `us-east-1`              | S3 region.                           |
| `S3_FORCE_PATH_STYLE`            | no       | true when endpoint set   | Path-style addressing (LocalStack).  |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | no | —             | S3 credentials (prod).               |
| `RESILIENCE_V1_DEAD_LETTER`      | no       | `false`                  | Copy exhausted-retry jobs to the dead-letter queue. |
| `LOG_LEVEL`                      | no       | `info`                   | `debug` enables debug logs.          |

Config is loaded from the **root `.env`** (with a worker-local `.env` fallback)
via the first-imported `load-env` module — do not duplicate vars per worker.

## Error Behavior

- **Validation** — malformed payloads fail `ExportJobPayloadSchema` immediately;
  the job fails fast and, after retries, dead-letters.
- **Missing / not-ready report version** — throws (`Report version not found` /
  `not ready for export`); the job fails and retries.
- **Idempotency** — the queue uses `attempts: 3`. The whole job is idempotent on
  `export_id`: S3 upload overwrites the same key, and the `Attachment` is
  **upserted** (not inserted), so a retry after a successful-but-unacked run
  (worker crash/stall) refreshes the row instead of failing on a duplicate PK.
- **Dead-letter + graceful shutdown** — exhausted jobs go to `dead-letter` (when
  enabled); `SIGTERM`/`SIGINT` drains the in-flight export and closes the worker,
  Prisma client, dead-letter queue, and Redis connection.

### Known limitations / follow-ups

- **DOCX fidelity** — the DOCX renderer is a lightweight line-based parser
  (headings, lists, bold/italic). Tables, code blocks, blockquotes, and nested
  lists are **not** rendered in DOCX (the HTML export supports them via `marked`).
  A full-fidelity DOCX renderer is a deliberate future change, not a hardening fix.
- **HTML body sanitization** — the project `title` is HTML-escaped (XSS-safe),
  but the markdown body (AI/RAG-sourced, semi-trusted) is rendered by `marked`
  **without sanitization**. Exports are served as download attachments, not inline
  app HTML. Adding body sanitization (e.g. `sanitize-html`) requires a new
  dependency and is a tracked follow-up; serving with `Content-Disposition:
  attachment` is recommended in the meantime.

## Running Locally

```bash
docker-compose up -d                                   # Postgres + Redis + LocalStack S3

npm run dev       --workspace=workers/export-worker
npm run build     --workspace=workers/export-worker
npm run typecheck --workspace=workers/export-worker
npm run lint      --workspace=workers/export-worker
```

Enqueue a `generate-export` job (or call `POST /research/{id}/export` against the
backend) for a project with a `ready` report version, then confirm the object
appears under `exports/{projectId}/{exportId}.{ext}` in S3 and an `Attachment`
row is written with `status = completed`.

## Test Coverage

```bash
npm run test     --workspace=workers/export-worker
npm run test:cov --workspace=workers/export-worker
```

Unit tests mock Prisma and the S3 uploader (no DB/S3/network needed). Current
coverage for `export-generation.processor.ts`: **99.06% statements / 100% lines /
100% functions / 94.11% branches** (the two uncovered branches are defensive
guards — an unreachable `undefined` line check and an unreachable empty-runs
fallback). All 15 tests pass. `index.ts`, `load-env.ts`, and the trivial
`s3-client.ts` passthrough are excluded from coverage (bootstrap / delegation).
```
