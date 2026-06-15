# embeddings-worker

## Purpose

Builds the **RAG index** for a research report. When a report version is ready it
chunks the report's markdown, generates vector embeddings (Gemini), and stores
them in Pinecone (vectors) and Postgres (`mrp_chunks` metadata) so the chat
feature can retrieve grounded context. It exists to keep this CPU/IO-heavy,
provider-rate-limited work off the API path and isolated behind a queue.

## Responsibilities

**Owns:**

- Consuming `embeddings-generate` jobs.
- Loading the report version's markdown from the DB (**reference-only payload** —
  content is never passed through Redis).
- Section-based chunking (`##` headings, ~1000-token chunks, 50-token overlap).
- Batched embedding via the Gemini provider (key-pool aware).
- A **safe-swap** write: upsert new Pinecone vectors → replace `mrp_chunks` rows
  in a transaction → delete stale/old-version vectors, in that order, so a crash
  mid-run never leaves the index unqueryable.
- Cross-version garbage collection of older versions' chunks/vectors.
- Best-effort workflow-step bookkeeping (shadow/cutover modes).

**Does NOT own:** retrieval/chat (the `chat` module), report generation, or
deletion-driven cleanup (`retention-worker`).

## Inputs and Outputs

### Input — `embeddings-generate` job

Validated by `EmbeddingsJobPayloadSchema` (`@workers/shared`); legacy snake_case
keys are normalized to camelCase before validation:

| Field               | Type   | Notes                              |
| ------------------- | ------ | ---------------------------------- |
| `researchProjectId` | uuid   | Owning project.                    |
| `reportVersionId`   | uuid   | Version whose markdown to embed.   |
| `correlationId`     | uuid?  | Trace correlation.                 |

### Outputs

- **Pinecone**: one vector per chunk, id `mrp:{projectId}:v{versionId}:chunk:{n}`,
  with `{research_project_id, report_version_id, section_name, chunk_index}` metadata.
- **Postgres** `mrp_chunks`: one row per chunk (content + `pineconeVectorId`).
- **Return**: `{ chunksCreated, vectorsStored }` (or `{ ..., status: 'workflow_step_not_claimed' }` in cutover mode).

## Dependencies

| Dependency             | How it is used                                                  |
| ---------------------- | -------------------------------------------------------------- |
| **Redis / BullMQ**     | Consumes `embeddings-generate`; routes exhausted jobs to `dead-letter`. |
| **PostgreSQL / Prisma**| Reads `report_versions`; reads/writes `mrp_chunks`.            |
| **Pinecone**           | Vector upsert/delete (injected `PineconeService`).            |
| **Gemini** (key pool)  | `embed()` for batched embeddings.                             |
| `@researchx/shared`    | `redis`, `logger`, `feature-flags`, `dead-letter`, `worker-failure-listener`, `state-machine`, `workflow-step-heartbeat`, job schema. |

## Configuration

| Variable                                 | Required | Default          | Purpose                                            |
| ---------------------------------------- | -------- | ---------------- | -------------------------------------------------- |
| `DATABASE_URL`                           | yes      | —                | Postgres connection.                               |
| `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT` | yes      | `localhost:6379` | Redis/BullMQ + key-pool Redis.                     |
| `PINECONE_API_KEY` / `PINECONE_INDEX_NAME` / `PINECONE_ENVIRONMENT` | yes | — | Pinecone access.                  |
| `GEMINI_API_KEY` (or key-pool vars)      | yes      | —                | Embedding provider credentials.                    |
| `LLM_KEY_POOL_ENABLED`                   | no       | `false`          | Route embeds through the Redis-backed key pool.    |
| `RESILIENCE_V1_WORKFLOW_SHADOW` / `..._WORKFLOW_CUTOVER` | no | `false` | Enable workflow-step bookkeeping (shadow/authoritative). |
| `RESILIENCE_V1_DEAD_LETTER`              | no       | `false`          | Copy exhausted-retry jobs to the dead-letter queue. |
| `LOG_LEVEL`                              | no       | `info`           | `debug` enables debug logs.                        |

Config is loaded from the **root `.env`**.

## Error Behavior

- **Validation / ownership** — malformed payloads and a report version that is
  missing or belongs to a different project throw before any write.
- **Empty content** — null markdown, no sections, or all-empty sections complete
  as a no-op (`{0, 0}`) with a warning; partial empties are filtered + warned.
- **Idempotency (safe-swap)** — the job is retry-safe: Pinecone upsert is
  idempotent on vector id; `mrp_chunks` are replaced inside a transaction; stale
  vectors are deleted **after** new rows commit, and ids in the new set are never
  deleted (prevents retry-corruption). A crash between phases leaves the prior
  index intact and the next retry re-converges.
- **Empty embeddings** — a chunk whose embedding comes back empty is skipped, not
  fatal.
- **Workflow steps** — in **shadow** mode, claim/transition failures are logged
  and ignored (the real embedding work proceeds). In **cutover** mode they are
  authoritative and rethrow; an unclaimable step short-circuits to
  `workflow_step_not_claimed`. On error, the step is marked `failed` on the final
  attempt and `pending` otherwise (defaulting to the queue's 3 attempts).
- **Graceful shutdown** — `SIGTERM`/`SIGINT` (guarded) drains the in-flight job,
  then closes the worker, **Prisma client, key-pool Redis service**, dead-letter
  queue, and the worker's Redis connection. `main()` failures (e.g. Pinecone init)
  are caught and exit non-zero.

### Known limitations

- `outputChecksum` written to the workflow step is a chunk-count marker
  (`count` zero-padded to 64 chars), **not** a content hash — left unchanged to
  preserve workflow-step comparison semantics.
- The worker carries pre-existing lint debt from deliberate `as any` interop
  shims between the worker's Prisma/types and the imported backend services;
  retyping that boundary is out of scope for hardening.

## Running Locally

```bash
docker-compose up -d                                       # Postgres + Redis

npm run dev       --workspace=workers/embeddings-worker
npm run build     --workspace=workers/embeddings-worker
npm run typecheck --workspace=workers/embeddings-worker
```

## Test Coverage

```bash
npm run test --workspace=workers/embeddings-worker         # jest --forceExit
npx jest --coverage --forceExit                            # from the worker dir
```

Unit tests mock Prisma, Pinecone, Gemini, the key-pool Redis service, and the
workflow state machine (no DB/Redis/Pinecone/network). Current coverage for
`embeddings.processor.ts`: **93% statements / 96% lines / 90% functions / 80%
branches** (25 tests). The remaining uncovered branches are structurally
hard-to-reach bootstrap/observability paths — the `undici` fetch polyfill (cannot
be unset under jest), the module-load key-pool Redis init-failure callback, and
the heartbeat warn shim — none on a critical path. `index.ts` is excluded from
coverage (bootstrap).
