# research-worker

## Purpose

The **orchestration core** of ResearchX. It drives a research project from a
submitted idea to a finished, versioned report by running a multi-stage BullMQ
pipeline of AI agents: decompose → execute expert agents → synthesize → (refine).
It also runs the reliability side-processors (watchdog, budget sweeper) and the
transactional **outbox dispatcher** that publishes downstream jobs. It exists to
keep long-running, fan-out, LLM-bound work off the API and to make that work
crash-safe and idempotent.

## Responsibilities

**Owns** (one Worker role per pipeline stage; roles are independently scalable):

- **submissions** — `processSubmission`: validate tier/entitlements, decompose
  the idea into tasks (Project Manager AI), create task rows + outbox events.
- **tasks** — `processTask`: run the assigned expert agent for one task,
  quality-score it, transition its state, and via `evaluateProjectState()` fan in
  to synthesis when all tasks finish.
- **synthesis** — `processSynthesis`: combine completed tasks into a Master
  Research Report version, compute benchmark scores + a synthesis checksum,
  enqueue PDF generation.
- **refinements** — `processRefinement`: thin orchestrator that creates
  refinement tasks and returns (fan-in handled by the task processor).
- **watchdog** — `processWatchdog`: detect and recover stalled submissions/tasks/
  synthesis.
- **budget_sweeper** — refund expired LLM budget reservations.
- **outbox-dispatch** — `processOutboxDispatch`: read the DB outbox and publish
  events to their target queues (the only correct way to publish events that must
  survive a transaction).

**Does NOT own:** PDF rendering (`pdf-worker`), embeddings (`embeddings-worker`),
exports, email, monitoring, or retention.

## Worker roles & scaling

A single process can run all roles or a subset, selected by
`RESEARCH_WORKER_GROUP` (`all` | `critical` | comma-list of roles). `critical` =
`submissions,tasks,synthesis`. This lets ops scale the expensive task role
independently. Concurrency auto-tunes from the Gemini tier (`GEMINI_TIER` /
`GEMINI_RPM_LIMIT`) to avoid rate-limit exhaustion.

## Inputs and Outputs

| Queue (consumed)        | Payload schema (`@workers/shared`)     | Produces                                  |
| ----------------------- | -------------------------------------- | ----------------------------------------- |
| `research-submissions`  | `SubmissionJobPayloadSchema`           | `research-tasks` (via outbox)             |
| `research-tasks`        | `TaskJobPayloadSchema`                 | `research-synthesis` / more tasks (via outbox) |
| `research-synthesis`    | `SynthesisJobPayloadSchema`            | `pdf-generation` (via outbox)             |
| `research-refinements`  | `RefinementJobPayloadSchema`           | `research-tasks` (via outbox)             |
| `pipeline-watchdog`     | (scheduler tick)                       | recovery re-enqueues                      |
| `outbox-dispatch`       | (scheduler tick)                       | publishes pending outbox events           |

Job options (attempts/backoff) come from the backend queue definitions
(`research.queue.ts`: submissions `attempts: 3`, tasks/synthesis `attempts: 2`).

## Dependencies

| Dependency             | How it is used                                                              |
| ---------------------- | --------------------------------------------------------------------------- |
| **Redis / BullMQ**     | All pipeline queues + dead-letter; multi-role worker host.                  |
| **PostgreSQL / Prisma**| Project/task/report-version state, workflow steps, outbox, budget ledger.   |
| **AI orchestration**   | Project Manager / Expert Agent / Integration AI via the shared container (`@workers/shared/ai-services-container`). |
| `@researchx/shared`    | `dependencies`, `logger`, `metrics`, `dead-letter`, `feature-flags`, `state-machine`, `workflow-step-heartbeat`, `tracing`, `health-server`, schemas. |
| `@backend/common/outbox` | Builds/publishes transactional outbox events.                            |

## Configuration

| Variable                                 | Default            | Purpose                                            |
| ---------------------------------------- | ------------------ | -------------------------------------------------- |
| `DATABASE_URL`, `REDIS_URL`/`REDIS_HOST` | —                  | Postgres / Redis connections.                      |
| `RESEARCH_WORKER_GROUP`                  | `all`              | Which worker roles this process runs.              |
| `GEMINI_TIER` / `GEMINI_RPM_LIMIT`       | `free` / `0`       | Drives per-role concurrency.                       |
| `TASK_JOB_ATTEMPTS` / `TASK_JOB_BACKOFF_DELAY_MS` | `3` / `30000` | Retry config for enqueued task jobs.         |
| `RESEARCH_WORKER_HEALTH_PORT`            | `9101`             | Health-check HTTP port.                            |
| `RESILIENCE_V1_*` flags                  | (see `feature-flags`) | Gate resilience behaviors (workflow shadow/cutover, budget, dead-letter, shared services, …). |
| `LOG_LEVEL`                              | `info`             | `debug` enables debug logs.                        |

Config is loaded from the **root `.env`**.

## Error Behavior

- **Validation** — every processor parses its payload with a shared zod schema
  before any work; malformed jobs fail fast.
- **Idempotency** — tasks/outbox events use deterministic ids + `skipDuplicates`;
  re-delivery recreates only still-pending work. State transitions are guarded so
  a concurrent actor cannot be overwritten.
- **Transactional outbox** — downstream jobs are written to the DB outbox inside
  the same transaction as the state change, then published by the dispatcher —
  guaranteeing at-least-once publish across crashes.
- **Workflow steps (shadow/cutover)** — in shadow mode, workflow-table failures
  are logged + metered and never block the real work; in cutover they are
  authoritative and rethrow.
- **Failure path** — processors guard-transition the report version/project to
  `failed` (secondary failures there are swallowed, never masking the original),
  then rethrow for BullMQ retry → dead-letter (when `RESILIENCE_V1_DEAD_LETTER`).
- **Watchdog** recovers work stranded by crashes; **budget sweeper** refunds
  expired reservations so a crashed job doesn't permanently consume budget.
- **Graceful shutdown** — a guarded `SIGTERM`/`SIGINT` handler closes all enabled
  workers and queues, the health server, and the shared Redis/Prisma dependencies.

### Notes / deliberately unchanged

- Several retry-classification sites default `job.opts.attempts ?? 1`. In
  production every job carries `opts.attempts` from its queue definition, so this
  default never fires; it was **not** changed because altering retry semantics
  across the orchestration core for a never-fires edge case is higher-risk than
  the (nil) benefit. Flagged for a future consistency pass.

## Running Locally

```bash
docker-compose up -d                                  # Postgres + Redis

# All roles in one process:
npm run dev --workspace=workers/research-worker
# Or a single role (independently scalable):
npm run dev:tasks --workspace=workers/research-worker

npm run build     --workspace=workers/research-worker
npm run typecheck --workspace=workers/research-worker
```

## Test Coverage

```bash
npm run test --workspace=workers/research-worker      # jest --forceExit
npx jest --coverage --forceExit                       # from the worker dir
```

Unit tests mock Prisma, Redis, the AI services, the state machine, and the
schemas (no DB/network/LLM). There is also a `full-pipeline.harness.spec.ts`
exercising submission→task→synthesis end-to-end against mocks. Current coverage:
**96% statements / 98% lines / 92% functions / 81% branches** across all
processors (452 tests, 22 suites). `index.ts` is excluded (bootstrap). Every
processor is ≥86% statements; the remaining uncovered branches are
workflow-shadow error-logging and defensive guard paths, none on a critical path.
