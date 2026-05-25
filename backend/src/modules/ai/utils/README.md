# AI · Utils (Coverage Policy)

## Overview

The **deterministic coverage floor** for research decomposition. Maps a project's
`(implementationIntent, industry)` to the set of `CoverageTag`s a report MUST
cover, so the Project Manager AI is checked against a hard requirement instead of
"trust the LLM." Also detects agent-routing skew and provides backup-task
templates for uncovered tags.

## Responsibilities

**Owns:** the intent→tags policy table, regulated-industry detection, the
required-tag computation (raw and tier-filtered), missing-tag diffing, per-tag
backup-task templates, and the ≤50%-per-agent skew rule.
**Does not own:** task generation (project-manager), tier gating
(`entitlements`), or the tag vocabulary (`validation/schemas`).

## Architecture

Pure functions over compile-time tables. `requiredTagsFor` (intent base tags +
regulatory override; unknown intent → conservative FULL fallback);
`requiredTagsForTier` (composes with `filterCoverageTagsByTier`); `missingTags`
(set diff); `defaultTaskFor` (backup template); `detectAgentSkew`.

## Interfaces

- `requiredTagsFor(intent, industry): CoverageTag[]`
- `requiredTagsForTier(intent, industry, tier): CoverageTag[]`
- `missingTags(required, taskCoverage[][]): CoverageTag[]`
- `defaultTaskFor(tag): BackupTaskTemplate`
- `detectAgentSkew(tasks, maxShareRatio=0.5): { agent, share } | null`

## Dependencies

`validation/schemas` (`COVERAGE_TAGS`/`CoverageTag`), `entitlements`
(`filterCoverageTagsByTier`). No I/O, no state.

## Configuration

None — `INTENT_BASE_TAGS`, `REGULATED_INDUSTRY_PATTERNS`, `FALLBACK_TAGS`, and
`BACKUP_TEMPLATES` are compile-time constants. The skew ratio is a parameter
(default 0.5).

## Error Handling

Total functions — no throws. **Fails conservative:** an unknown intent yields the
full coverage set (over-cover rather than ship a hollow report); a regulated
industry always adds `regulatory`.

## Running Locally

Pure library — exercised via its unit tests or transitively by the PM AI.

## Test Coverage

```bash
npx jest --coverage --collectCoverageFrom='modules/ai/utils/**/*.ts' \
  --collectCoverageFrom='!modules/ai/utils/**/*.spec.ts' modules/ai/utils
```

- **20 tests; 100% lines, 92% branches.** Covers every intent, the FULL fallback,
  regulated-industry override, tier filtering, missing-tag diffing, backup
  templates, and skew detection (balanced + violating). The single uncovered
  branch is a defensive `regulatory`-already-present guard (no current intent set
  includes it).

## Changes from prior implementation

Lint cleared only. Logic was already correct, fail-conservative, and fully
documented — no behavior change.
