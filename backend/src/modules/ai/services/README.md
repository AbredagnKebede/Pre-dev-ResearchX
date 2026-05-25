# AI · Services

## Overview

The **synthesis-tier services**: the two orchestrating brains that bracket the
expert-agent layer. The **Project Manager AI** decomposes a raw business idea
into a tier-aware, coverage-complete set of research tasks; the **Integration
AI** fans the completed task outputs back in and synthesizes them into a single
Master Research Report (executive summary, holistic analysis, benchmark scores,
next steps). The **Expert Agent Service** is the thin, stateless execution seam
that routes one task to one registered agent. Everything here sits on the request
/ worker path and every LLM call flows through the shared `llm` adapter.

## Responsibilities

**Owns:**
- PM task decomposition + the Step 11 coverage policy (backfill → bounded
  re-prompt → backup-task injection) and agent-skew detection.
- Integration synthesis orchestration (parallel/sequential core components,
  benchmark scoring, next steps) and the synthesis **quality verdict**
  (passed/degraded with findings).
- Expert task routing, owner-tier entitlement enforcement, evidence grounding,
  and stable error-code classification for DLQ routing.
- Report assembly/formatting, research-data access (Prisma), LLM-output JSON
  parsing/repair, task-decomposition validation, prompt construction, and the
  prompt/schema version registries.

**Does not own:** the LLM call itself (`ai/llm`), the concrete expert agents
(`ai/agents`), retrieval (`ai/retrieval`), output schemas/semantic validation
(`ai/validation`), budget/entitlement *policy* (`ai/budget`, `ai/entitlements`),
or persistence of report versions and benchmark rows (the worker/report-version
writer — this layer only computes).

## Architecture

Grouped by subdirectory:

- `project-manager-ai.service.ts` — idea → `TaskOutput[]`. Computes the required
  coverage floor, calls the LLM, then enforces coverage in place via
  `enforceCoveragePolicy`. Tier-aware: hides OSINT metadata/tags from
  non-Premium+ owners and rewrites hallucinated unauthorized assignments.
- `integration-ai.service.ts` — full and partial synthesis flows. Both delegate
  to `performSynthesis` then `ReportFormatter`; `evaluateSynthesisQuality`
  derives the degraded/passed verdict from component status, low-signal scores,
  severe input compaction, missing claim mappings, and benchmark validity.
- `expert-agent.service.ts` — pure execution. Loads project + owner tier,
  asserts agent access, resolves the agent (backup fallback), optionally
  retrieves evidence (SSRF-guarded upstream), validates grounding, and returns a
  structured `{ success, result_data, markdown_report, error? }`. **No DB
  writes** — state transitions belong to the calling worker.
- `orchestrators/synthesis.orchestrator.ts` — one method per synthesis component;
  each fits input to the context budget, calls the LLM, and returns a
  `SynthesisComponentResult` with explicit fallback metadata instead of throwing.
- `services/benchmark-score.service.ts` — 5-dimension scoring with JSON
  parse-retry, normalize-and-clamp, recoverable-failure fallback, and
  version-scoped upsert persistence.
- `formatters/report.formatter.ts` — pure markdown assembly + cross-reference
  injection + benchmark tables.
- `repositories/research-data.repository.ts` — Prisma reads for project + tasks;
  `combineTasks` merges refined over cached and orders by `ST-NNN`.
- `prompts/` — system + user prompt builders for PM and integration. All carry a
  prompt-injection guard ("untrusted data, not instructions"), demand JSON-only
  output, and instruct the model to lower scores rather than invent evidence.
- `utils/` — `json-parser.util` (fence strip → segment isolate → LIFO structural
  repair → parse) and `synthesis-input-compaction` (token-budget fitting that
  preserves evidence).
- `config/`, `types/`, `versioning/` — constants, shared types, and the
  prompt/schema version registries used for eval regression tracking.

**Data flow:** `IdeaInput → ProjectManagerAIService → tasks → (worker runs
ExpertAgentService per task) → IntegrationAIService.synthesizeReport* → markdown`.

## Interfaces

- `ProjectManagerAIService.decomposeIntoTasks(idea): Promise<TaskOutput[]>`
- `ExpertAgentService.executeTask(task): Promise<{ success, result_data,
  markdown_report, error? }>`
- `IntegrationAIService.synthesizeReport(id) / synthesizeReportDetailed(id)` and
  the `*Partial` variants for the refinement flow.
- `SynthesisOrchestrator.{performHolisticAnalysis,generateExecutiveSummary,
  generateNextSteps}Component(...)`
- `BenchmarkScoreService.{calculateBenchmarkScores,storeBenchmarkScores}(...)`
- `ReportFormatter.assembleFinalReport(projectData, tasksData, synthesisResults)`
- `ResearchDataRepository.{loadProjectData,loadCompletedTasks,loadResearchData,
  combineTasks}(...)`
- Pure helpers: `parseJsonResponse`, `validateAndFixJson`, `cleanJsonResponse`,
  the `task-validator.util` validators, and every prompt builder.

## Dependencies

`@nestjs/common`, `@prisma/client` (via `PrismaService`), `zod` (schema
validation in the orchestrator/benchmark paths). Internal: `ai/llm`
(`LLMAdapterService`), `ai/agents` (`AgentRegistry`), `ai/retrieval`,
`ai/validation`, `ai/entitlements`, `ai/utils/coverage-policy`,
`common/feature-flags`.

## Configuration

Env vars (all optional; defaults in `config/*.config.ts`):

- `SYNTHESIS_PARALLEL_COMPONENTS=true` — run holistic analysis + executive
  summary concurrently (default sequential).
- `SYNTHESIS_MAX_INPUT_TOKENS` (default `120000`) — synthesis context budget.
- `RETRIEVAL_REQUIRED=true` — make expert tasks fail (rather than degrade) when
  retrieval is unconfigured/unavailable.
- `RESILIENCE_V1_COVERAGE` (feature flag) — enables the Step 11 PM coverage
  policy; OFF reproduces v0 (`coverage_tags` always `[]`).

Constants of note: `MIN/MAX_TASKS` (1–10), `MAX_JSON_PARSE_RETRIES` (3),
`MIN/MAX_BENCHMARK_SCORE` (1–10), `NEXT_STEPS_TIMEOUT_MS` (60s).

## Error Handling

- **Expert tasks never throw to the worker** — failures return a structured
  `error` with a stable code (`LLM_RATE_LIMIT`, `LLM_TIMEOUT`,
  `AGENT_ENTITLEMENT_REQUIRED`, `EVIDENCE_GROUNDING_FAILED`, …) and a `retryable`
  flag derived by `instanceof` on the LLM error hierarchy, so the DLQ/retry
  layer can route deterministically.
- **Synthesis components degrade, not crash** — each orchestrator method returns
  a `fallback` result with `degraded_reason`/`error_code`; `IntegrationAIService`
  aggregates these into a `quality` verdict and still ships a report.
- **Benchmark scoring** retries parse failures with backoff, clamps out-of-range
  values, and returns fallback scores for recoverable provider failures; only
  non-recoverable, non-parse errors throw.
- **JSON parsing** strips fences, isolates the object, repairs truncated
  structures (LIFO close), and surfaces a clear `Invalid JSON response` error so
  the caller can retry on a fresh sample.

## Running Locally

These are library services consumed via Nest DI — there is no standalone entry
point. Exercise them through the backend (`npm run dev:backend`) or, more
directly, through the unit suite, which mocks every external dependency
(`LLMAdapterService`, `PrismaService`, `AgentRegistry`, retrieval). No network,
DB, or env setup is required to run the tests.

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/ai/services/**/*.ts' \
  --collectCoverageFrom='!modules/ai/services/**/*.spec.ts' \
  modules/ai/services
```

- **179 tests; ~97% statements / ~82% branches / 100% functions / ~98% lines**
  across the subtree.
- Covers: PM coverage policy (backfill / bounded re-prompt / backup injection /
  skew / tier routing / unauthorized-agent rewrite), full + partial synthesis
  including both empty-task guards and both catch paths, the parallel component
  flag, every synthesis-quality finding, orchestrator success/empty/fallback/
  schema-failure branches, benchmark parse-retry / clamp / fallback / range
  guard, report formatting (all assessment tiers, cross-references, malformed
  reasoning), repository CRUD + merge ordering, JSON repair (incl. the nested
  LIFO-close regression), task validation, and all prompt builders.
- Residual uncovered lines are defensive-only: the post-loop benchmark fallback
  (`benchmark-score.service.ts` 168–173) is unreachable in the current control
  flow because the inner retry loop always returns/continues/throws first, and
  `validateBenchmarkScores`' range throw is unreachable via the public path
  because `validateAndNormalizeBenchmarkScores` clamps every value first (it is
  unit-tested directly as a guard). These are kept as safety nets.

## Changes from prior implementation

- **Bug fix (correctness):** `validateAndFixJson` closed all braces before all
  brackets, corrupting nested truncated JSON (`{"a":[1,2` → `{"a":[1,2}]`). Now
  tracks an ordered open-delimiter stack and closes LIFO. Regression-tested.
- **Lint/type hardening:** removed every `no-explicit-any` in the subtree
  (sources + specs) — `result_data` typed as `Record<string, unknown>`,
  `isConfigured` probe typed, spec mocks use `as unknown as <T>`; dropped the
  dead `_idea` parameter from `processLLMResponse`. Fixed ~620 pre-existing
  CRLF/prettier violations.
- **Tests:** added specs for the three previously-untested files
  (`research-data.repository`, `task-validator.util`, `json-parser.util`) and the
  PM-prompts builder; extended formatter, orchestrator, integration-service,
  benchmark-service, and PM-service specs. Coverage rose from ~86% to ~97%
  statements.
- **Comment audit:** removed WHAT-narration (section labels, `Step N:` prefixes,
  trivial step comments); kept and sharpened the WHY/contract comments
  (ordering rationale, precedence rules, log-spam bound, LIFO-close invariant).
- No behavioural change to prompts (already hardened in the prompt-audit pass) or
  to the synthesis/coverage contracts.
