# AI · Clients

## Overview

The **worker-facing entry points** for the three AI orchestration roles. Each
client is a thin function module that the BullMQ research-worker processors call
to run a unit of AI work: project-manager task decomposition, expert-agent task
execution, and integration/synthesis report generation. The clients exist
because workers run outside the Nest DI container and cannot inject the AI
services directly — these modules bridge that gap.

## Responsibilities

**Owns:** the worker call surface (`callProjectManagerAI`, `callExpertAgent`,
`callIntegrationAI*`) and the per-process service resolution strategy (shared
injected instance vs. lazy fallback).
**Does not own:** the AI logic itself (delegated to `ProjectManagerAIService`,
`ExpertAgentService`, `IntegrationAIService`), provider selection, or queueing.

## Architecture

Each client follows one shape — an **injection seam** with two module-level
singletons:

- `injectedXService` — set by the worker bootstrap via `setXService(...)` when
  the `RESILIENCE_V1_SHARED_SERVICES` flag is ON, so all three clients share one
  `LLMAdapterService` (and one circuit breaker) per worker process.
- `lazyXService` — built once, on first call, by a fallback factory that wires
  the full DI graph (Prisma, Redis, providers, adapter, registry/orchestrators).
  Used only when the bootstrap never registered a shared instance (legacy v0).

`getXService()` resolves in priority order: injected → lazy-cached → build-lazy.
The exported `callX*` functions resolve the service and forward the call —
they hold no logic of their own.

## Interfaces

- `setProjectManagerAIService(svc | null)` / `callProjectManagerAI(idea)` →
  `Array<{ task_id, task_name, assigned_agent, coverage_tags[] }>`.
- `setExpertAgentService(svc | null)` / `callExpertAgent(task)` →
  `{ success, result_data: Record<string, unknown>, markdown_report, error? }`.
- `setIntegrationAIService(svc | null)` /
  `callIntegrationAI(id)` → markdown string;
  `callIntegrationAIWithMetadata(id)` → `SynthesisReportResult`;
  `callIntegrationAIPartial(id, updated, cached)` → markdown string;
  `callIntegrationAIPartialWithMetadata(id, updated: TaskData[], cached: TaskData[])`
  → `SynthesisReportResult`.

## Dependencies

`@nestjs/config`, `dotenv` (self-loads `../../../../.env` when `DATABASE_URL` is
absent, i.e. in a bare worker process), and the AI service classes plus their
transitive DI graph (`PrismaService`, `RedisService`, the LLM providers and
adapter, `AgentRegistry`, synthesis orchestrators/formatters).

## Configuration

- `DATABASE_URL` — presence gates the dotenv self-load.
- `RESILIENCE_V1_SHARED_SERVICES` — when ON the bootstrap registers shared
  services through the setters; when OFF the lazy factory path is used. The
  clients themselves read no other env directly; provider keys/limits are read
  by the constructed services.

## Error Handling

The clients do not catch — they forward both resolved envelopes and thrown
errors from the underlying services unchanged. `callExpertAgent` returns a
structured `{ success: false, error }` envelope produced by the service rather
than throwing; the synthesis/PM paths reject on the service's thrown errors so
the worker's retry/dead-letter machinery can act on them.

## Running Locally

Exercised through the research-worker, or directly via the unit tests. To run a
client against real infra, register a service through its setter from a script
with Postgres/Redis up; otherwise the lazy factory will attempt to connect on
first call.

## Test Coverage

```bash
npx jest --coverage --collectCoverageFrom='modules/ai/clients/**/*.ts' \
  --collectCoverageFrom='!modules/ai/clients/**/*.spec.ts' modules/ai/clients
```

- **5 tests; 100% of functions, 100% of the routing logic.** Each client's
  injected-service routing, argument forwarding, and result/failure-envelope
  propagation is covered, plus the convenience wrappers
  (`callIntegrationAI` / `callIntegrationAIPartial`).
- **Intentional carve-out:** the lazy real-DI factory branches
  (`getXService` fallback) are not unit-tested — they are pure bootstrap wiring
  that constructs Prisma/Redis/providers and require a live infra harness with
  no branching logic of their own beyond the singleton guards. This is why line
  coverage sits at ~60% while functional coverage of the call surface is
  complete; no critical or happy path is left uncovered.

## Changes from prior implementation

- `callExpertAgent` return type narrowed `result_data: Record<string, any>` →
  `Record<string, unknown>` (no `any`).
- `integration-client` partial-synthesis params re-typed from inline
  `Array<{ … : any }>` to the canonical `TaskData[]` from
  `integration-ai.types`, matching `IntegrationAIService`'s signature. The
  research-worker `toIntegrationTask` mapper was updated to coerce its
  `unknown` `resultData` to `Record<string, unknown>` (consistent with the
  existing coercion in `research-data.repository.ts`).
- Added the previously-absent `clients.spec.ts`.
