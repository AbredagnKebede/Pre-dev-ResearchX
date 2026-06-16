# pdf-worker

## Purpose

Renders the final **Master Research Report PDF**. When a report version's
markdown is ready, this worker converts it to a styled PDF (headless Chrome via
Puppeteer), stores it in S3, records the attachment, advances the
project/report-version state machine to its terminal "completed/ready" states,
and (transactionally, via the outbox) enqueues the embeddings job. It isolates
the heavy, memory-hungry browser rendering behind a queue.

## Responsibilities

**Owns:**

- Consuming `pdf-generation` jobs.
- Loading the report version's markdown from the DB (reference-only payload).
- markdown → HTML → PDF rendering (shared per-process Puppeteer browser).
- Uploading the PDF to S3 and recording an idempotent `Attachment(kind='generated_report')`.
- Advancing `report_versions` → `ready` and `research_projects` → `completed`.
- Enqueuing the downstream embeddings job through the transactional outbox.
- Workflow-step bookkeeping (shadow/cutover) + heartbeat during render.

**Does NOT own:** report synthesis (`research-worker`), embeddings
(`embeddings-worker`), DOCX/HTML exports (`export-worker`), or download URLs.

## Inputs and Outputs

### Input — `pdf-generation` job (`generate-pdf`)

Validated by `PdfJobPayloadSchema` (`@workers/shared`):

| Field                 | Type   | Notes                          |
| --------------------- | ------ | ------------------------------ |
| `research_project_id` | uuid   | Owning project.                |
| `report_version_id`   | uuid   | Version to render.             |
| `correlation_id`      | uuid?  | Trace correlation.             |
| `job_id`              | string?| Stable id (also the BullMQ jobId). |

### Outputs

- **S3**: `mrp/{projectId}/v{versionNumber}/master.pdf` (`application/pdf`).
- **Postgres**: idempotent `Attachment` row (sha256 checksum, size, page estimate);
  `report_versions.mrpPdfAttachmentId`/`status='ready'`; `research_projects.status='completed'`.
- **Outbox → queue**: `embeddings-generate` job for the same version.
- **Return**: `{ research_project_id, report_version_id, attachment_id, status }`
  where `status` is `completed`, `completed_degraded`, or `workflow_step_not_claimed`.

## Dependencies

| Dependency             | How it is used                                                              |
| ---------------------- | --------------------------------------------------------------------------- |
| **Redis / BullMQ**     | Consumes `pdf-generation`; routes exhausted jobs to `dead-letter`.          |
| **PostgreSQL / Prisma**| Reads report version + project; writes attachment/version/project/outbox in one transaction. |
| **Puppeteer / Chrome** | Renders the PDF (shared browser, per-job page).                            |
| **S3**                 | Stores the PDF (`@workers/shared/s3`; LocalStack in dev).                  |
| `@researchx/shared`    | `dependencies` (Prisma/Redis), `logger`, `metrics`, `s3`, `feature-flags`, `dead-letter`, `state-machine`, `workflow-step-heartbeat`, `health-server`, job schema. |
| `@backend/common/outbox` | Builds the transactional embeddings outbox event.                        |

## Configuration

| Variable                                 | Required | Default          | Purpose                                            |
| ---------------------------------------- | -------- | ---------------- | -------------------------------------------------- |
| `DATABASE_URL`                           | yes      | —                | Postgres connection.                               |
| `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT` | yes      | `localhost:6379` | Redis/BullMQ connection.                           |
| `S3_BUCKET_NAME` (+ AWS/LocalStack vars) | no       | `researchx-dev-documents` | PDF storage (see export-worker for the full S3 matrix). |
| `PDF_WORKER_HEALTH_PORT`                 | no       | `9102`           | Health-check HTTP port.                            |
| `RESILIENCE_V1_WORKFLOW_SHADOW` / `..._WORKFLOW_CUTOVER` | no | `false` | Workflow-step bookkeeping mode.                    |
| `RESILIENCE_V1_DEAD_LETTER`              | no       | `false`          | Copy exhausted-retry jobs to the dead-letter queue. |
| `LOG_LEVEL`                              | no       | `info`           | `debug` enables debug logs.                        |

Puppeteer's Chrome is installed via the package `postinstall`
(`puppeteer browsers install chrome`). Config is loaded from the **root `.env`**.

## Error Behavior

- **Validation / missing data** — malformed payloads, a missing report version,
  missing markdown, or a missing project throw before rendering.
- **Idempotency** — fully retry-safe: the S3 key is version-deterministic; the
  attachment is **updated** when one already exists (else created); an
  already-`ready`/`degraded` version with a PDF short-circuits to success without
  re-rendering; state transitions are guarded so a concurrent process cannot be
  overwritten.
- **Failure path** — on error the worker best-effort transitions the version →
  `failed` and project → `failed` (guarded; a secondary failure there does not
  mask the original error), marks the workflow step `failed` on the final attempt
  (else `pending`, defaulting to the queue's 3 attempts), then rethrows for retry/DLQ.
- **Graceful shutdown** — guarded `SIGTERM`/`SIGINT` drains the worker and
  **closes the Puppeteer browser** (or a zombie Chrome leaks), the health server,
  the dead-letter queue, and shared Redis/Prisma.

### Security

The report markdown is AI/RAG-sourced (semi-trusted) and is rendered by a
headless browser, so injection is taken seriously:

- The markdown is **HTML-escaped before** the markdown→HTML transforms, so any
  embedded `<script>`/`<img onerror=…>` becomes inert text; only the intended,
  fixed tag set is added.
- The user-controlled project `title` is HTML-escaped before interpolation.
- **JavaScript is disabled** on the render page (`setJavaScriptEnabled(false)`)
  as defense-in-depth — the report is static HTML/CSS and needs no scripting,
  which neutralizes any residual handler and blocks render-time outbound requests.

### Known limitation

`markdownToHtml` is a deliberately minimal regex renderer (headings, lists,
bold). Tables, code blocks, and links are not specially rendered. The security
property above does **not** depend on its fidelity (escaping happens first).

## Running Locally

```bash
docker-compose up -d                                  # Postgres + Redis + LocalStack S3
npm install --workspace=workers/pdf-worker            # postinstall fetches Chrome

npm run dev       --workspace=workers/pdf-worker
npm run build     --workspace=workers/pdf-worker
npm run typecheck --workspace=workers/pdf-worker
```

## Test Coverage

```bash
npm run test --workspace=workers/pdf-worker           # jest --forceExit
npx jest --coverage --forceExit                       # from the worker dir
```

Unit tests mock Prisma, Puppeteer, S3, and the state machine (no DB/browser/
network). Current coverage: **`pdf-generation.processor.ts` 97% statements /
100% lines / 100% functions / 80.6% branches**; **`browser-pool.ts` 100%
across the board**; 33 tests. `index.ts` is excluded (bootstrap). The remaining
uncovered branches are workflow-shadow error logging paths exercised structurally
but not asserted line-by-line.
