# Files Module

## Overview

Handles **user file attachments** for research projects via a direct-to-S3
presigned-upload flow. The browser uploads bytes straight to S3 (the API never
proxies file content); this module issues the presigned POST, finalizes and
verifies the upload, serves metadata + presigned downloads, and reaps abandoned
uploads. It exists to let users attach supporting documents (PDFs, images,
office docs, text) to a project without routing large payloads through the API.

## Responsibilities

**Owns:**

- The `files/*` endpoints (presign-upload, complete-upload, get attachment).
- The attachment lifecycle: `pending` → `completed` / `failed`, persisted as
  `Attachment` rows.
- Upload safety: content-type allowlist, size limits, UUID-derived S3 keys,
  per-user/per-project pending caps, presign rate-limiting, and SHA-256 +
  size + content-type verification on completion.
- Background reaping of stale `pending` uploads (`FilesCleanupService`).

**Does not own:**

- Authorization policy (delegates to `ResearchProjectAccessService`).
- The actual S3 transport / presigning primitives (delegates to `S3Service`).
- Authentication (`JwtAuthGuard`).
- Downstream processing of uploaded files (embeddings, etc.).

## Architecture

```
FilesController (files/*, JwtAuthGuard)
  └─ FilesService
       presignUpload:  rate-limit → assertCanUpload → validate size/type
                       → withPendingUploadCapLock { enforce caps + create row }
                       → S3 presigned POST  (compensate: delete row on failure)
       completeUpload: load row → assertCanUpload → S3 metadata + size/type check
                       → optional checksum verify → optimistic transition to completed
       getAttachment:  load row → assertCanRead|Download → metadata (+ presigned GET)

FilesCleanupService (OnModuleInit interval, leader-locked)
  └─ mark expired pending rows 'failed' + delete their S3 objects (batched)
```

- **Distributed lock** (`withPendingUploadCapLock`) closes the TOCTOU window on
  the per-user/per-project pending caps; **optimistic `updateMany(status:'pending')`**
  makes completion idempotent and race-safe.
- `files.config.ts` centralizes tunables + the content-type allowlist;
  `readPositiveIntegerEnv` parses env overrides with safe fallbacks.

## Interfaces

All routes require a Bearer JWT.

| Method & path | Body / Param | Response | Notes |
| ------------- | ------------ | -------- | ----- |
| `POST files/presign-upload` | `PresignUploadRequestDto` | `201` `PresignUploadResponseDto` | Returns S3 POST url + fields; creates a `pending` row. |
| `POST files/complete-upload` | `CompleteUploadRequestDto` (`attachment_id`, optional `checksum`) | `200` `CompleteUploadResponseDto` | Verifies the S3 object; idempotent if already completed. |
| `GET files/:attachmentId` | `?include_download_url=bool` | `200` `AttachmentMetadataResponseDto` | UUID-validated; adds presigned GET when `completed` and requested. |

**Capability mapping:** presign/complete → `attachment:upload`; get without URL →
`attachment:read`; get with URL → `attachment:download`.

## Dependencies

| Dependency                      | Source            | Use                                              |
| ------------------------------- | ----------------- | ------------------------------------------------ |
| `ResearchProjectAccessService`  | `research-access` | All capability checks.                           |
| `S3Service`                     | `common/s3`       | Presigned POST/GET, object metadata, get/delete. |
| `PrismaService`                 | `common/prisma`   | `Attachment` rows.                               |
| `RedisService`                  | `common/redis`    | Presign rate-limit + pending-cap/cleanup locks.  |
| `JwtAuthGuard`                  | `auth`            | Authentication.                                  |

## Configuration

All optional, parsed by `readPositiveIntegerEnv` (positive-int or fallback):

| Variable | Default | Purpose |
| -------- | ------- | ------- |
| `FILES_MAX_UPLOAD_BYTES` | 20 MiB | Max upload size (enforced at presign and on completion vs S3 metadata). |
| `FILES_UPLOAD_EXPIRES_SECONDS` | 900 | Presigned POST lifetime. |
| `FILES_DOWNLOAD_EXPIRES_SECONDS` | 3600 | Presigned GET lifetime. |
| `FILES_PENDING_UPLOAD_TTL_SECONDS` | 900 | Age after which a `pending` row is reapable. |
| `FILES_STALE_CLEANUP_INTERVAL_SECONDS` | 3600 | Cleanup sweep interval + lock TTL. |
| `FILES_PRESIGN_RATE_LIMIT` / `_WINDOW_SECONDS` | 20 / 60 | Per-user presign rate limit. |
| `FILES_PENDING_UPLOADS_PER_USER` / `_PER_PROJECT` | 25 / 100 | Concurrent pending-upload caps. |

Content-type allowlist (`USER_UPLOAD_CONTENT_TYPES`) is compile-time in
`files.config.ts`. Transitive: `DATABASE_URL`, Redis, `S3_*`/`AWS_*`, `JWT_*`.

## Error Handling

- **Authorize before act**, on every operation.
- **Fail-closed infra:** rate-limiter or lock unavailability → `ServiceUnavailable`
  (never silently allow); lock not acquired → `Conflict`.
- **Compensation:** if S3 presigning fails after the row is created, the orphan
  `pending` row is deleted.
- **Verification on completion:** S3 size/content-type must match the presigned
  metadata; optional SHA-256 is recomputed from the actual bytes and must match —
  mismatches → `BadRequest`.
- **Idempotent/race-safe completion:** optimistic `updateMany(status:'pending')`;
  a lost race where the row is already `completed` returns success, otherwise
  `Conflict`.
- **Cleanup** is leader-locked, batched, per-row optimistic; an S3 delete failure
  is logged (with project/uploader context) but does not roll back the `failed`
  transition or abort the batch.
- Every catch logs with `error instanceof Error ? … : String(error)` — no silent
  failures, no unstringifiable logs.

## Running Locally

```bash
docker-compose up -d            # postgres, redis, localstack(s3) (from repo root)
npm run dev:backend

# 1) presign  2) POST bytes to S3  3) complete  4) GET metadata + download URL
curl -s -X POST http://localhost:3000/api/v1/files/presign-upload \
  -H "Authorization: Bearer <token>" -H 'Content-Type: application/json' \
  -d '{"research_project_id":"<id>","file_name":"a.pdf","content_type":"application/pdf","size_bytes":1024}'
```

### Integration tests (env-gated — mirror `.github/workflows/ci.yml`)

```bash
RUN_FILES_PRISMA_TESTS=true npm test --workspace=backend -- files.prisma.integration
RUN_LOCALSTACK_TESTS=true AWS_ENDPOINT_URL=http://localhost:4566 S3_FORCE_PATH_STYLE=true \
  npm test --workspace=backend -- files.localstack.integration
RUN_FILES_E2E_TESTS=true NODE_OPTIONS=--experimental-vm-modules \
  npm test --workspace=backend -- files.e2e.integration
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/files/**/*.ts' \
  --collectCoverageFrom='!modules/files/**/*.spec.ts' \
  modules/files
```

- **52 unit tests passing** (7 integration tests skip without their env flags):
  presign (caps, lock serialization, rate-limit, oversize/type rejection,
  compensation, key-sanitization), complete (idempotency, state machine, S3
  size/type/checksum verification, races), get (read vs download capability,
  pending, signing failures), cleanup (leader lock, optimistic transition, S3
  failure tolerance), config, DTO validation, controller HTTP wiring.
- **Coverage: 100% statements / 100% functions / 100% lines; 91% branches.**
- **Not covered (and why):** residual branches are non-logic only — env-default
  field initializers (`readPositiveIntegerEnv` fallbacks), Swagger decorator
  metadata on the controller, and `/* istanbul ignore */` DI constructors. Every
  executable logic branch — including all error/verification paths and the
  non-`Error` log-stringification fallbacks — is covered.

## Notable changes from the prior implementation

- **No functional source change** — the upload/verification/cleanup logic was
  already production-grade (UUID keys, allowlist, distributed lock, optimistic
  transitions, checksum verification). Hardening was limited to:
  - Removing `let attachment` (→ `const`) and a redundant JSDoc restatement.
  - **Clearing all lint errors** (42 → 0), including `no-explicit-any` violations
    across the unit and env-gated integration specs (typed mocks +
    `ExecutionContext`).
  - Adding tests for the non-`Error` log-stringification branches (lock
    acquire/release, S3 delete failure).
