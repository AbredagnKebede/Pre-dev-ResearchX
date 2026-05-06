-- Resilience Tier 1 migration (Sprint 2)
-- Steps shipped: 10 (per-project budget counters), 11 (task coverage tags),
--                13 (synthesis input checksum)
--
-- All changes are additive and backwards-compatible. Columns default to NULL
-- so flag-OFF code paths (Step 10 / Step 13 disabled) continue to ignore them.

-- =========================================================================
-- Step 10: per-project execution budget counters
-- =========================================================================
-- These columns mirror the Redis-tracked reservations so we have a durable
-- source of truth for cost dashboards even after Redis eviction.
-- The actual runtime enforcement reads/writes Redis (Lua scripts); the DB
-- columns are updated via finalize() in `ProjectBudgetService` and surfaced
-- on the project detail endpoint.

ALTER TABLE research_projects
  ADD COLUMN IF NOT EXISTS llm_calls_count        INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS llm_tokens_used        BIGINT      NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS llm_calls_limit        INTEGER,
  ADD COLUMN IF NOT EXISTS llm_tokens_limit       BIGINT,
  ADD COLUMN IF NOT EXISTS budget_exceeded_at     TIMESTAMP(6);

COMMENT ON COLUMN research_projects.llm_calls_count IS
  'Step 10: count of finalised LLM calls for this project (Redis-authoritative for live enforcement, DB for reporting).';
COMMENT ON COLUMN research_projects.llm_tokens_used IS
  'Step 10: cumulative tokens consumed (sum of prompt + completion across all calls).';
COMMENT ON COLUMN research_projects.llm_calls_limit IS
  'Step 10: per-project ceiling, NULL = use tier default from BUDGET_LIMITS env config.';
COMMENT ON COLUMN research_projects.llm_tokens_limit IS
  'Step 10: per-project token ceiling, NULL = use tier default.';
COMMENT ON COLUMN research_projects.budget_exceeded_at IS
  'Step 10: timestamp when LLMBudgetExceededError was first raised — used by reconciler to skip recovery.';

CREATE INDEX IF NOT EXISTS idx_research_projects_budget_exceeded
  ON research_projects (budget_exceeded_at)
  WHERE budget_exceeded_at IS NOT NULL;

-- =========================================================================
-- Step 11: task coverage tags (closed enum, persisted as TEXT[])
-- =========================================================================
-- Tags drive the coverage policy floor (see ai/utils/coverage-policy.ts).
-- Stored as a Postgres TEXT[] for cheap GIN lookups in future ad-hoc queries
-- (e.g. "find projects missing regulatory coverage"). The application layer
-- enforces the closed enum via Zod (`CoverageTagSchema`) — we deliberately
-- avoid a Postgres ENUM type because future tags would require migrations.
ALTER TABLE research_tasks
  ADD COLUMN IF NOT EXISTS coverage_tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

COMMENT ON COLUMN research_tasks.coverage_tags IS
  'Step 11: closed-enum coverage tags satisfied by this task (market, tech, regulatory, gtm, financial, consumer, risk, osint).';

-- GIN index supports `coverage_tags && ARRAY['market']::TEXT[]` containment
-- queries for diagnostics and the per-section retry endpoint (Step 12).
CREATE INDEX IF NOT EXISTS idx_research_tasks_coverage_tags
  ON research_tasks USING GIN (coverage_tags);

-- =========================================================================
-- Step 13: synthesis content-level idempotency
-- =========================================================================
-- Synthesis_input_checksum keys on (project_id, sorted task IDs, sorted
-- task output hashes, prompt version). When a refinement re-runs with the
-- same inputs, the checksum lookup hits and we skip the 4× LLM calls.

ALTER TABLE report_versions
  ADD COLUMN IF NOT EXISTS synthesis_input_checksum VARCHAR(64);

COMMENT ON COLUMN report_versions.synthesis_input_checksum IS
  'Step 13: sha256 of (promptVersion + sorted taskIds + sorted task output hashes). Used by synthesis processor to skip redundant LLM calls.';

-- Lookup index — most queries filter by (research_project_id, status, checksum)
CREATE INDEX IF NOT EXISTS idx_report_versions_synthesis_checksum
  ON report_versions (research_project_id, synthesis_input_checksum)
  WHERE synthesis_input_checksum IS NOT NULL;
