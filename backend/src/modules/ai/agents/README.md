# AI · Agents

## Overview

The **expert-agent layer**: nine domain specialists plus a general-purpose
fallback, a shared abstract base that owns the full LLM execution lifecycle, a
registry for discovery/validation, and a DI initializer that wires concrete
agents into the registry at module start. Each agent turns one research task
(`TaskContext`) into a structured `AgentResult` (`result_data` + Markdown
report), going through a guarded multi-attempt LLM flow with parse repair,
schema/semantic validation, evidence grounding, and optional quality repair.

## Responsibilities

**Owns:**
- The execution lifecycle (`BaseExpertAgent.execute`): prompt assembly with
  cross-cutting guardrails, multi-attempt LLM calls, JSON clean/repair/parse,
  the flag-gated 3-stage Zod migration, semantic validation, quality-repair
  re-prompting, attempt-metadata attachment, and stable error mapping.
- The nine domain agents (market intelligence, finance, engineering, consumer
  psychology, legal/policy, marketing, risk analysis, OSINT) + the adaptive
  backup agent — each contributing its system/user prompts, result shape,
  structural validation, and Markdown rendering.
- The registry (`AgentRegistry`) and the initializer (`AgentInitializerService`).
- Per-agent quality scoring (`quality/quality-scorer.ts`).

**Does not own:** the LLM call mechanics, provider selection, budgets (`ai/llm`,
`ai/budget`); routing/decomposition (`ai/services` PM); retrieval (`ai/retrieval`);
the authoritative output schemas + semantic heuristics (`ai/validation`); or task
state transitions (the worker — agents never write to the DB).

## Architecture

- `base/base-expert-agent.ts` — the abstract engine. `execute()` runs up to
  `MAX_PARSE_CORRECTION_ATTEMPTS + 1` attempts: build prompt (guardrails first,
  then per-agent system prompt, then evidence), call the LLM, clean → repair →
  parse, run Zod (Stage 9a warn / 9b disagreement metric / 9c sole authority),
  per-agent `validateResponse`, semantic checks, then Markdown + evidence
  contract + attempt metadata. Failures re-prompt with a correction or
  quality-repair message; exhaustion throws a **retryable** `LLMOutputValidationError`
  so BullMQ resamples. `handleError` maps non-LLM errors to `AgentExecutionError`.
- `base/base-expert-agent.interface.ts` — config, options, `ValidationResult`,
  constructor params.
- `agent.interface.ts` — `TaskContext`, `AgentResult`, `ExpertAgent`,
  `AgentMetadata`.
- `agent.definitions.ts` — static metadata (id, name, capabilities,
  knowledge sources, coverage tags) for every agent.
- `implementations/*-agent.ts` — concrete agents. Each declares a typed result
  interface and implements `buildSystemPrompt`, `buildUserPrompt`,
  `parseResponse`, `validateResponse`, `generateMarkdownReport`.
- `agent.registry.ts` — `Map`-backed registry: register/get/has/validate,
  metadata projection (drops `execute`), capability search.
- `agent-initializer.service.ts` — `OnModuleInit` hook constructing all nine
  agents with the injected `LLMAdapterService` and registering them.
- `quality/quality-scorer.ts` — scores a generated report (sections, word range,
  required fields, source count) and produces repair findings.

**Guardrails.** `AGENT_SYSTEM_GUARDRAILS` is prepended to every system prompt so
the immutable operating frame (prompt-injection resistance + anti-fabrication)
precedes any user-controlled idea/source text; the agent's own "return ONLY JSON"
instruction stays last for output-format recency.

## Interfaces

- `BaseExpertAgent.execute(context, options?) => Promise<AgentResult>`
- Each concrete agent's constructor: `new XAgent(llmAdapter: LLMAdapterService)`
- `AgentRegistry.{register,registerAll,get,getAll,getMetadata,getAllMetadata,
  getByCapability,has,validateAgent,getAgentIds,getCount}`
- `AgentInitializerService.onModuleInit()`
- `scoreOutput`, `createQualityFindings` (quality-scorer)

## Dependencies

`@nestjs/common`, `zod`. Internal: `ai/llm` (`LLMAdapterService`, error
hierarchy), `ai/validation` (`AGENT_OUTPUT_SCHEMAS`, pipeline helpers, metrics),
`ai/retrieval` (evidence grounding/formatting), `ai/services/versioning`
(attempt metadata + prompt/schema versions), `common/feature-flags`.

## Configuration

No direct env vars. Behaviour is governed by feature flags read in the base
class via `BACKEND_FLAGS`:

- `RESILIENCE_V1_ZOD_STAGE_2` — emit Zod-vs-legacy disagreement metrics.
- `RESILIENCE_V1_ZOD_STAGE_3` — Zod becomes the sole authority; a failure throws
  `LLMSchemaValidationError` and the legacy `validateResponse` is skipped.

Per-agent `config` (temperature, maxTokens, retries) is set in each constructor;
`execute` options control `skipValidation`, `skipMarkdownGeneration`, and
`qualityRepair`.

## Error Handling

- Up to `MAX_PARSE_CORRECTION_ATTEMPTS + 1` attempts; each failed parse/validation
  appends a correction prompt and retries, so a transient malformed sample
  self-heals without failing the task.
- Exhaustion throws a **retryable** `LLMOutputValidationError` (or the underlying
  `LLMBaseError` if one surfaced) so the BullMQ retry loop resamples on a fresh
  provider/seed.
- `LLMSchemaValidationError` (Stage 9c) is a retryable subclass of
  `LLMOutputValidationError`, carrying the agent id and Zod issues.
- Non-LLM exceptions are wrapped in `AgentExecutionError` (non-retryable) with the
  agent + task ids and the original cause.
- `parseResponse` repairs truncated JSON via the base helper before `JSON.parse`,
  surfacing a clear `Invalid JSON response from LLM` error otherwise.

## Running Locally

Agents are NestJS-instantiated and consumed through `ExpertAgentService` /
worker processors — there is no standalone entry point. The unit suite mocks the
LLM adapter entirely (`LLMAdapterService` stub returning canned `content`), so no
network, keys, or DB are needed to exercise the full execution flow.

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/ai/agents/**/*.ts' \
  --collectCoverageFrom='!modules/ai/agents/**/*.spec.ts' \
  --collectCoverageFrom='!modules/ai/agents/**/*test-utils.ts' \
  modules/ai/agents
```

- **81 tests; ~88% statements / ~90% functions / ~88% lines** across the subtree.
- Covers: the full `execute` flow and all three Zod stages (warn / disagreement /
  sole-authority throw), correction + quality-repair re-prompting, attempt
  metadata, error classification, the registry (register/overwrite/metadata/
  capability search) and initializer (all nine agents registered), the
  quality-scorer, and each agent's accept-valid / reject-placeholder contract via
  the shared test utility. A dedicated regression test pins the base-class JSON
  LIFO-close fix.
- Residual uncovered lines are predominantly the optional Markdown sub-field
  branches in each agent's `generateMarkdownReport` (only the fields present in a
  fixture render) — above the 80% floor with no critical path uncovered.

## Changes from prior implementation

- **Bug fix (correctness):** `BaseExpertAgent.validateAndFixJson` closed all
  braces before all brackets, corrupting nested truncated JSON (`{"a":[1,2` →
  `{"a":[1,2}]`). Now tracks an ordered open-delimiter stack and closes LIFO
  (same fix applied in `ai/services/utils/json-parser.util.ts`). Regression-tested.
- **Type hardening:** eliminated all `no-explicit-any` in the subtree (the
  contract `Record<string, any>` → `Record<string, unknown>` across
  `agent.interface`, `base-expert-agent.interface`, and the base class; each agent
  now declares a typed result interface it parses into, and every `forEach`
  callback is typed). Removed dead `_context` parameters from static
  `buildSystemPrompt` overrides. Typed test mocks via `as unknown as`. Fixed the
  pre-existing CRLF/prettier violations across the subtree.
- **Tests added:** `agent.registry.spec.ts` and `agent-initializer.service.spec.ts`
  (both were 0% coverage) and the JSON-repair regression block.
- **Comment audit:** removed section-label WHAT-comments from the Markdown
  generators and validators; kept the WHY comments (guardrail ordering, Zod stage
  rationale, LIFO-close invariant, double-wrap extraction).
