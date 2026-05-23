# AI · Evals

## Overview

The **offline evaluation harness** for the AI pipeline: a fixed golden set of
research ideas, a deterministic property scorer, an optional LLM-as-judge rubric,
and a version-aware regression detector. It is a CI/dev quality gate that scores
generated reports against expectations and fails when a prompt or schema change
degrades quality — it is **not** on the request path.

## Responsibilities

**Owns:** the golden cases, the deterministic checks (sections, sources,
forbidden claims, risk coverage), the judge rubric contract + parser, the
score-delta regression rule, and the run orchestration that combines them into a
report.
**Does not own:** generating candidate outputs (the caller supplies an
`EvalCandidateProvider`), invoking the judge LLM (supplied as `EvalJudgeProvider`),
or storing baselines.

## Architecture

- `golden-set.ts` — six versioned cases (normal, regulated, technical, local,
  legal-sensitive, adversarial-injection). `getGoldenEvalCases()` returns deep
  copies so callers cannot mutate the frozen source.
- `deterministic-evaluator.ts` — pure scorer. Normalizes report+resultData to a
  lowercase haystack and substring-checks required sections / forbidden claims /
  risk coverage; counts sources from `retrieval_audit.sources`, then
  `resultData.sources`, then unique markdown URLs. Returns a 0–1 mean of four
  sub-scores.
- `judge-rubric.ts` — the six-dimension rubric prompt + `parseJudgeRubricOutput`,
  which strictly validates the judge JSON (every dimension present, score in
  [0,1], non-empty rationale) and computes the average.
- `score-delta.ts` — keys scores by `case:prompt:schema` and flags a regression
  when `current - baseline < -threshold`; an unseen version is "no baseline",
  not a regression.
- `eval-runner.ts` — `runGoldenSetEval` runs each case (deterministic + optional
  judge), assembles failures, applies the regression check, and returns a
  `GoldenEvalReport`.

## Interfaces

- `runGoldenSetEval(candidateProvider, judgeProvider?, options?)` →
  `GoldenEvalReport { goldenSetVersion, rubricVersion, passed, minScore,
  regressionThreshold, results[], deltas[] }`.
- `evaluateDeterministicProperties(case, output)` → `DeterministicEvalResult`.
- `parseJudgeRubricOutput(raw)` → `ParsedJudgeScore` (throws on invalid).
- `calculateScoreDeltas(current, baseline, threshold?)` → `EvalScoreDelta[]`.
- `getGoldenEvalCases()` → deep-copied `GoldenEvalCase[]`.

## Dependencies

None beyond the AI `IdeaInput` type. Pure functions; all I/O (candidate
generation, judge calls, baseline storage) is injected by the caller.

## Configuration

Per-run via `GoldenEvalRunnerOptions`: `cases` (defaults to the golden set),
`minScore` (default `0.75`), `regressionThreshold` (default `0.05`),
`baselineScores` (default none). Versions are compile-time constants
(`GOLDEN_EVAL_SET_VERSION`, `GOLDEN_EVAL_RUBRIC_VERSION`) stamped into the report.

## Error Handling

`runGoldenSetEval` isolates each case in a `try/catch`: a thrown candidate or
judge-parse error becomes a failing result (`Evaluation error: …`) rather than
aborting the batch, so the report still covers every other case. The judge parser
throws on malformed output (a deliberate strict contract); that throw is caught
per-case by the runner. The deterministic scorer is total and never throws.

**Known limitation (intentional):** detection is substring-based — a report that
*mentions* a forbidden phrase in a refuting context can be flagged. This is a
coarse, fast property gate, not a semantic judge; the LLM rubric is the semantic
layer.

## Running Locally

Pure library. Wire a candidate provider (e.g. the integration synthesis path)
and optionally a judge provider, then call `runGoldenSetEval`. Exercised
standalone by the unit tests with no external services.

## Test Coverage

```bash
npx jest --coverage --collectCoverageFrom='modules/ai/evals/**/*.ts' \
  --collectCoverageFrom='!modules/ai/evals/**/*.spec.ts' modules/ai/evals
```

- **23 tests; 100% lines, 100% functions, ~92% branches across the subtree.**
  Covers the three source-counting fallbacks, the zero-requirement guards, every
  deterministic failure type, the below-threshold and regression messages, the
  per-case error isolation (candidate throw + judge-parse throw), and every
  judge-parser rejection branch.

## Changes from prior implementation

- **Per-case error isolation** in `runGoldenSetEval`: one throwing case no longer
  aborts the whole run; it is recorded as a failing result.
- **Zero `minSourceCount` guard** in the deterministic scorer: a zero requirement
  now scores 1 instead of producing `NaN` that would poison `totalScore`.
- Added a dedicated `deterministic-evaluator.spec.ts` and extended the judge and
  runner specs; cleared lint.
