-- Align partial indexes (created in 20260503000002_resilience_tier1) with
-- the full-table indexes declared in `schema.prisma`.
--
-- Why: Prisma's `@@index([…])` cannot express a `WHERE … IS NOT NULL` clause.
-- Tier1 created partials with the same names as the schema's declared
-- (full) indexes, which causes `prisma migrate diff` to report drift on
-- every CI run — drift that we deliberately ignored before the migration
-- gate was added in this sprint.
--
-- We drop the partials and recreate as full indexes. Cost: ~kB of additional
-- index storage for the NULL rows. Benefit: `prisma migrate diff --exit-code`
-- in CI now actually catches real drift instead of being a permanent false
-- positive.
--
-- Idempotent: uses IF EXISTS / IF NOT EXISTS so re-application is safe.

-- 1. research_projects.budget_exceeded_at
DROP INDEX IF EXISTS "idx_research_projects_budget_exceeded";
CREATE INDEX IF NOT EXISTS "idx_research_projects_budget_exceeded"
  ON "research_projects" ("budget_exceeded_at");

-- 2. report_versions composite (research_project_id, synthesis_input_checksum)
DROP INDEX IF EXISTS "idx_report_versions_synthesis_checksum";
CREATE INDEX IF NOT EXISTS "idx_report_versions_synthesis_checksum"
  ON "report_versions" ("research_project_id", "synthesis_input_checksum");

-- 3. research_tasks.coverage_tags GIN index — schema now declares it via
--    `@@index([coverageTags], type: Gin)` (added in this same change set).
--    The previous tier1 migration already created an identical GIN under
--    the same name; this DROP/CREATE makes it explicit + idempotent so
--    `migrate diff` no longer flags it as "in DB but not in schema".
DROP INDEX IF EXISTS "idx_research_tasks_coverage_tags";
CREATE INDEX IF NOT EXISTS "idx_research_tasks_coverage_tags"
  ON "research_tasks" USING GIN ("coverage_tags");
