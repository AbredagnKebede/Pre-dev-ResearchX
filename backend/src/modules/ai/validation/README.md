# AI · Validation

## Overview

The **LLM output validation layer**: turns a raw model string into a typed,
schema-valid, semantically-sane object, and tracks validation telemetry. This is
the gate every agent / project-manager response passes before it is trusted —
malformed, hallucinated, or prompt-echoing output is rejected here so the BullMQ
retry loop can sample a clean response instead.

## Responsibilities

**Owns:** the multi-stage parse/clean/repair/validate pipeline, the per-agent Zod
output schemas (the evidence contract + the nine expert schemas + decomposition /
holistic / benchmark schemas), the numeric-coercion preprocessing, the semantic
heuristics (prompt-echo, placeholder, vague-sentinel), and an in-process
validation-metrics counter shim.
**Does not own:** the LLM call, retry policy, or evidence *retrieval* (the
evidence contract schema is consumed by `ai/retrieval`).

## Architecture

- `llm-output-pipeline.ts` — ordered stages: `guardEmptyResponse` →
  `cleanLLMResponse` (strip fences/BOM/prose) → `repairJson` (trailing commas,
  unclosed braces/brackets, string-aware) → `parseJsonSafe` (one repair pass) →
  `validateWithSchema` (Zod) → `validateSemantics`. `runValidationPipeline`
  composes them; each stage throws a typed error (`EmptyLLMResponseError`,
  `JsonParseError`, `SchemaValidationError`).
- `schemas/agent-output.schemas.ts` — `coerceNumeric` normalises decorated
  numbers (`"$1,200"`, `"45%"`) without rejecting; `EvidenceContractSchema`
  enforces source/claim grounding + unique source IDs; per-agent schemas apply
  Stage-9b refinements (e.g. finance must have a non-empty revenue projection).
- `agent-validation-metrics.ts` — increment-only counter shim
  (`agentValidationMetrics` singleton) for zod-failure, zod-vs-legacy
  disagreement, coverage-gap, agent-skew, and unauthorized-PM-agent counters;
  `snapshot()` for assertions, `resetForTest()` for isolation.

## Interfaces

- `runValidationPipeline<T>(rawContent, { schema?, taskDescription?, logger? })` →
  `T` (throws on any stage failure).
- Stage functions are individually exported: `guardEmptyResponse`,
  `cleanLLMResponse`, `repairJson`, `parseJsonSafe`, `validateWithSchema`,
  `validateSemantics`.
- `AGENT_OUTPUT_SCHEMAS` registry + each named schema; `EvidenceContractSchema`.
- `agentValidationMetrics.record*` / `snapshot` / `resetForTest`.

## Dependencies

`zod` (schemas + coercion), `@nestjs/common` (`Logger`). No I/O — pure functions
plus an in-memory counter map.

## Configuration

None. Behaviour is fixed by the schemas and heuristic pattern lists
(`PLACEHOLDER_PATTERNS`, `VAGUE_SENTINEL_PATTERN`, `ECHO_PATTERNS`). The metrics
shim is intentionally minimal and will be superseded by the Step 15 OpenTelemetry
adapter.

## Error Handling

Each stage fails fast with a specific error type so callers can distinguish
empty-response / parse / schema / semantic failures and decide retry vs. abort.
`coerceNumeric` is deliberately **non-throwing** — normalisation never rejects;
rejection is the schema's job. Semantic validation returns a structured
`{ valid, warnings, errors }`; the pipeline throws only on hard `errors`, logging
`warnings`.

**Known limitation (intentional):** semantic checks are substring/regex
heuristics — they can flag a legitimate output that quotes a forbidden phrase, and
will miss a paraphrased echo. They are a cheap first gate, not a semantic judge
(the `ai/evals` LLM rubric is the semantic layer).

## Running Locally

Pure library. `import { runValidationPipeline }` and pass a raw LLM string plus an
optional schema. Exercised entirely by unit tests — no services or env needed.

## Test Coverage

```bash
npx jest --coverage --collectCoverageFrom='modules/ai/validation/**/*.ts' \
  --collectCoverageFrom='!modules/ai/validation/**/*.spec.ts' modules/ai/validation
```

- **166 tests; 100% lines, ~96% branches across the subtree.** Covers every
  pipeline stage (clean/repair/parse/schema/semantic), all nine agent schemas +
  coercion edge cases (numeric, non-numeric string, decoration-only string), the
  evidence-contract grounding + duplicate-ID refinement, every semantic heuristic
  (echo / placeholder / vague-sentinel / short-output), and the full
  validation-metrics surface.
- Remaining uncovered lines are a defensive escape branch in `repairJson` and the
  parse-error preview path — above the 80% floor with no critical path uncovered.

## Changes from prior implementation

- Added `agent-validation-metrics.spec.ts` (the shim was previously at 0%
  coverage); covered every counter, the snapshot-isolation guarantee, and reset.
- Added tests for the evidence-contract duplicate-source-ID refinement, the
  numeric-coercion passthrough branches, and the vague-sentinel semantic check.
- Lint/format cleanup across the subtree. No behavioural source changes — the
  pipeline and schemas were already correct; this pass closed the coverage and
  documentation gaps.
