# Common Infrastructure (`src/common`)

## Overview

Shared infrastructure used across the backend API and (via copy/import) the
workers. Each subdirectory wraps one piece of cross-cutting plumbing —
Redis, S3, Pinecone, Prisma, BullMQ queues, the transactional outbox, retry
policy, retention scheduling, and feature flags — behind a NestJS-injectable
service or a set of pure helpers. Domain modules depend on these rather than
talking to the underlying SDKs directly.

## Responsibilities

- **`redis/`** — ioredis wrapper (`RedisService`) with typed get/set/incr/decr,
  TTL inspection (surfaced as `retry_after_seconds` on 429s), a rate-limit
  helper, and `getClient()` for pub/sub and Lua eval.
- **`s3/`** — `S3Service`: presigned PUT/GET, multipart, object delete/head,
  configured from env (supports LocalStack via `AWS_ENDPOINT_URL` +
  `S3_FORCE_PATH_STYLE`).
- **`pinecone/`** — `PineconeService`: byte-aware sub-batched vector upsert
  (caps each request at 1.5 MB / 100 vectors) with retry on transient 5xx /
  network errors, plus metadata-filtered query.
- **`prisma/`** — `PrismaService`: Nest lifecycle-managed Prisma client.
- **`queues/`** — BullMQ producer services, one per queue (`research`,
  `embeddings`, …); queue names mirror the worker consumers.
- **`outbox/`** — transactional outbox helpers (`createQueueOutboxEvent`,
  `claimNextOutboxEvent`, `dispatchOutboxEvent`, `dispatchOutboxBatch`). The
  **only correct way to publish events that must survive a DB transaction**:
  events are written in the same transaction as the state change, then a
  dispatcher claims them CAS-style and publishes to BullMQ / Redis.
- **`retry/`** — task-attempt configuration shared by producers and workers.
- **`schedulers/`** — `RetentionSchedulerService`: leader-locked
  (Redis `SET NX PX`) registration of repeatable retention jobs + a daily
  hard-delete backstop.
- **`feature-flags.ts`** — frozen-at-load feature flag accessor.

## Architecture

The outbox is the load-bearing pattern. State changes and their side-effect
events are committed atomically; a dispatcher then drains them:

```
┌─ request transaction ─────────────┐
│ prisma.$transaction([             │
│   <domain state change>,          │
│   createQueueOutboxEvent(...)      │  ← event row, status='pending'
│ ])                                │
└───────────────────────────────────┘
                 │
                 ▼  (separate dispatcher loop)
   claimNextOutboxEvent()  ── CAS: pending→publishing
                 │
        dispatchOutboxEvent()
         ├─ bullmq.queue.publish → queue.add(...)
         └─ collaboration.side_effect → redis.publish / notification upsert
                 │
        published | retry_scheduled | dead_letter
```

Retry uses exponential backoff with a max-attempt cap; exhausted events are
dead-lettered rather than lost. Stale `publishing` rows are reclaimed so a
dispatcher crash never strands work.

## Interfaces

### `outbox/outbox-events.ts`

| Function | Purpose |
|---|---|
| `buildQueueOutboxPayload(queue, job, data, opts?)` | Build a typed BullMQ publish payload |
| `createQueueOutboxEvent(prisma, input)` | Idempotent upsert by idempotency key |
| `createQueueOutboxEvents(prisma, inputs)` | Bulk insert with `skipDuplicates` |
| `claimNextOutboxEvent(prisma, opts?)` | CAS-claim the next due event (or reclaim stale) |
| `dispatchOutboxEvent(prisma, queues, event, opts?)` | Publish one event; returns outcome |
| `dispatchOutboxBatch(args)` | Claim + publish a batch, emit metrics |

### `redis/redis.service.ts`

`get` / `set` / `increment` / `decrement` / `delete` / `del` / `ttl` /
`checkRateLimit` / `getClient`.

## Dependencies

NestJS (`@nestjs/common`, `@nestjs/config`), ioredis, BullMQ, Prisma,
`@aws-sdk/client-s3` (+ presigners), `@pinecone-database/pinecone`.

## Configuration

| Env var | Purpose |
|---|---|
| `REDIS_URL` / `REDIS_HOST` / `REDIS_PORT` | Redis connection |
| `AWS_*`, `S3_BUCKET`, `AWS_ENDPOINT_URL`, `S3_FORCE_PATH_STYLE` | S3 / LocalStack |
| `PINECONE_API_KEY`, `PINECONE_INDEX_NAME` | Pinecone |
| `DATABASE_URL` | Prisma / Postgres |

Integration specs are gated by `RUN_FILES_PRISMA_TESTS`,
`RUN_LOCALSTACK_TESTS`, `RUN_FILES_E2E_TESTS`, `RETENTION_USE_S3_MOCK_FS`
(see root `CLAUDE.md`).

## Error Handling

- **Outbox** preserves BullMQ publish options across retries; publish failures
  schedule a backoff retry and dead-letter after the attempt cap. Delivery
  semantics are intentionally at-least-once with idempotency keys for dedup.
- **Pinecone** retries only transient (5xx / network) upsert errors; 4xx
  surfaces immediately as a caller bug.
- **Retention scheduler** logs init failures without throwing so a Redis blip
  never crashes module init.

## Running Locally

```bash
docker-compose up -d            # postgres, redis, localstack(s3)
npm run dev:backend

# Run common unit tests
npx jest src/common

# Gated integration tests (see root CLAUDE.md for the full matrix)
RUN_LOCALSTACK_TESTS=true AWS_ENDPOINT_URL=http://localhost:4566 \
  S3_FORCE_PATH_STYLE=true npx jest src/common/files
```

## Test Coverage

Unit specs cover the outbox event lifecycle (create / claim / dispatch /
retry / dead-letter / side effects / metrics), S3 presigning and object
operations, and the retention scheduler's leader-lock and job-registration
paths. All `any` casts removed in favor of typed structural mocks
(`as unknown as <ConcreteType>` / local internals types). 30 passing tests
across the subtree.

## Changes from prior implementation

- All `any` casts removed from `outbox`, `s3`, `schedulers` specs and the one
  `Record<string, any>` in `pinecone.service.ts` → `Record<string, unknown>`.
- Spec mocks now cast through concrete types (`PrismaLike`, `Queue`,
  `S3Client`, `RetentionQueue`, `PrismaService`, `RedisService`).
- Redundant WHAT-comments removed from `redis.service.ts` and the queue
  producers; WHY/contract comments (outbox delivery semantics, Pinecone byte
  cap, TTL Redis semantics, `del` alias rationale) retained.
