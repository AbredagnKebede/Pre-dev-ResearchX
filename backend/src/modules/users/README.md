# Users Module

## Overview

Owns the authenticated user's ability to **delete their own account**. Deletion is
a GDPR-style two-stage process: an immediate, durable **soft-delete** (the account
is deactivated, PII is scrubbed, and sessions are revoked) followed by a
**hard-delete** after a 30-day grace window (data is permanently purged by the
retention worker). The module exists to give users a self-service "delete me"
endpoint while honoring the platform's data-retention guarantees.

## Responsibilities

**Owns:**

- The `DELETE /users/me` endpoint and its `202 Accepted` contract.
- The synchronous **soft-delete transaction**: flip `status` to `deleted`, set
  `deletedAt`, anonymize PII (`email`, `firstName`, `lastName`, `passwordHash`),
  and revoke all active refresh tokens — atomically.
- Scheduling the **prompt hard-delete** accelerator job on the retention queue.

**Does not own:**

- The actual hard-delete / artifact purge (S3 objects, Pinecone vectors, project
  rows). That belongs to `retention-worker`.
- The retention **backstop** that guarantees eventual purge regardless of this
  module. That belongs to `common/schedulers/retention-scheduler`.
- Authentication / token issuance (delegated to the `auth` module's
  `JwtAuthGuard` and `@CurrentUser`).
- User creation, profile reads/updates, password changes (auth module).

## Architecture

```
UsersController (DELETE /users/me, JwtAuthGuard, 202)
   └─ UsersService.deleteAccount(userId)
        ├─ prisma.user.findUnique({ select: id, status })   // existence + idempotency
        ├─ prisma.$transaction:                              // DURABLE source of truth
        │     ├─ user.update         (status, deletedAt, PII scrub)
        │     └─ refreshToken.updateMany (revoke active sessions)
        └─ scheduleHardDelete(userId)  → retentionQueue.cleanupQueue.add (best-effort)
```

- `users.controller.ts` — transport only: guard, Swagger, `202` status, extracts
  `user.id` from the token. No business logic.
- `users.service.ts` — the deletion workflow. `deleteAccount` orchestrates;
  `scheduleHardDelete` is an isolated best-effort enqueue helper.
- `dto/delete-account-response.dto.ts` — the response contract.

**Core invariant:** the database transaction is the single durable source of
truth. After it commits, the account is deleted even if every downstream step
fails. The queued hard-delete job only *accelerates* purge; the daily
retention-scheduler backstop independently purges any `deleted` account past the
grace window. Consequently a failed enqueue degrades purge latency, never
correctness.

## Interfaces

### `DELETE /users/me` — Delete current account

- **Auth:** Bearer JWT (`JwtAuthGuard`). Operates strictly on the token's own
  `user.id` (no path/body identifier → no IDOR surface).
- **Input:** none.
- **Output:** `202 Accepted`, `DeleteAccountResponseDto`:
  ```json
  {
    "status": "queued",
    "message": "Account deletion queued successfully. Data will be permanently removed after 30 days.",
    "hard_delete_after_days": 30
  }
  ```
  - `status: "already_deleted"` (still `202`) if the account was already deleted —
    idempotent, no side effects.
- **Errors:** `401 Unauthorized` if the JWT is missing/invalid, or if its subject
  no longer exists.

### Outbound: retention queue message

`cleanupQueue.add('cleanup-user-hard-delete', payload, opts)`:

```ts
payload = { job_id: string /* uuid */, mode: 'user', user_id: string, hard_delete: true }
opts    = { jobId: `retention-hard-delete-${userId}`, delay: 30d_in_ms }
```

The fixed `jobId` makes the enqueue idempotent (BullMQ drops duplicates). The
`delay` defers execution to the end of the grace window; the worker re-validates
eligibility before purging.

## Dependencies

| Dependency       | Source                          | How it is used                                            |
| ---------------- | ------------------------------- | --------------------------------------------------------- |
| `PrismaService`  | `common/prisma`                 | Load user, run the soft-delete transaction.               |
| `RetentionQueue` | `common/queues` (`QueuesModule`)| Enqueue the delayed hard-delete job.                      |
| `JwtAuthGuard`   | `auth/guards`                   | Authenticate the request.                                 |
| `@CurrentUser`   | `auth/decorators`               | Inject the authenticated `User` into the handler.         |
| `uuid`           | npm (already a dependency)      | Generate the informational `job_id`.                      |

## Configuration

The module reads **no** environment variables directly. The grace window is a
compile-time constant: `HARD_DELETE_AFTER_DAYS = 30` (and its derived
`HARD_DELETE_DELAY_MS`) in `users.service.ts`. Runtime config it depends on
transitively:

| Variable       | Type   | Default     | Required | Consumed by              |
| -------------- | ------ | ----------- | -------- | ------------------------ |
| `DATABASE_URL` | string | —           | Yes      | `PrismaService`          |
| `REDIS_URL` / `REDIS_HOST`+`REDIS_PORT` | string/number | `localhost:6379` | Yes (one form) | `RetentionQueue` |
| `JWT_*`        | —      | —           | Yes      | `auth` module guard      |

## Error Handling

- **User not found** → `UnauthorizedException` (valid token, missing subject):
  forces re-authentication without confirming the row's absence.
- **Already deleted** → returns `already_deleted`; no transaction, no enqueue
  (idempotent).
- **Soft-delete transaction failure** → propagates (the request fails) because the
  durable state could not be written; nothing is enqueued. This is the only path
  that *should* fail the request.
- **Enqueue failure** → caught, logged at `error` level with stack, and
  **swallowed**. The response stays `202 queued` because the soft-delete is already
  durable and the daily backstop guarantees eventual purge. No silent failure —
  every enqueue failure is logged with the affected `userId`.

## Running Locally

From `backend/`:

```bash
docker-compose up -d            # postgres + redis (from repo root)
npm run dev:backend

# Obtain a JWT via the auth module, then:
curl -i -X DELETE http://localhost:3000/api/v1/users/me \
  -H "Authorization: Bearer <token>"
# → 202 { "status": "queued", ... }
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/users/**/*.ts' \
  --collectCoverageFrom='!modules/users/**/*.spec.ts' \
  modules/users
```

- **13 tests, all passing** across `users.service.spec.ts` (not-found, idempotent
  already-deleted, PII scrub + token revocation, delayed-job shape + fixed jobId,
  **no redundant soft job**, message interpolation, **enqueue-failure still
  succeeds**, non-`Error` rejection logging, `select` projection),
  `users.controller.spec.ts` (delegation, `202`, `JwtAuthGuard` applied), and
  `users.module.spec.ts` (module loads).
- **Coverage: 100% statements / 100% functions / 100% lines.**
- **Not covered (and why):** residual branch percentage is entirely
  Swagger/NestJS decorator-metadata (`@ApiResponse` option objects, constructor
  parameter-property emit) — declarative configuration, not runtime logic. Every
  executable logic branch is covered.

## Notable behavior changes from the prior implementation

- **Removed the redundant immediate `cleanup-user` (soft) enqueue.** The inline
  transaction already performs the soft-delete; the worker's soft path repeated
  it verbatim (no extra cleanup). Only the delayed hard-delete is now enqueued.
- **Enqueue is non-fatal.** Previously an enqueue failure surfaced as a `500`
  *after* the account was already soft-deleted; now it is logged and the request
  still returns `202`, relying on the durable DB state + backstop.
- These are internal queue-emission changes; the HTTP contract is unchanged.
