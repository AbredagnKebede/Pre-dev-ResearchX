-- Resilience v1 — Sprint 4 / Step 18: research_workflow shadow row.
--
-- Each ResearchProject gets exactly one ResearchWorkflow row written at
-- submission time when `RESILIENCE_V1_WORKFLOW_SHADOW=true`. In shadow mode
-- the legacy reconciler still drives state from `research_projects`; the
-- workflow row is read-only, populated in parallel so Step 19's planned
-- v1/v2 dry-run can compare reconciler decisions before any cutover.
--
-- Steps 19, 20, 21 are NOT YET implemented — see roadmap §Sprint 4. Until
-- those land, this table is shadow-only and never read by any code path.
--
-- All DDL uses IF NOT EXISTS so re-runs against a DB that already has the
-- table (e.g. earlier `prisma db push`) succeed without error.

CREATE TABLE IF NOT EXISTS "research_workflows" (
    "id"                      UUID         NOT NULL,
    "research_project_id"     UUID         NOT NULL,
    "phase"                   VARCHAR(50)  NOT NULL,
    "correlation_id"          UUID,
    "total_tasks"             INTEGER      NOT NULL DEFAULT 0,
    "terminal_tasks"          INTEGER      NOT NULL DEFAULT 0,
    "failed_sub_cause"        VARCHAR(100),
    "v2_last_evaluated_at"    TIMESTAMP(6),
    "created_at"              TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"              TIMESTAMP(6) NOT NULL,

    CONSTRAINT "research_workflows_pkey" PRIMARY KEY ("id")
);

-- 1-to-1 with research_projects (the schema declares @unique on the FK column).
-- Unique guarantees a duplicate insert from a re-delivered submission cannot
-- create two shadow rows for the same project — safe-to-ignore conflict.
CREATE UNIQUE INDEX IF NOT EXISTS "research_workflows_research_project_id_key"
    ON "research_workflows" ("research_project_id");

-- Phase-scan index — the reconciler v2 (when implemented in Step 19) will
-- query "all workflows in phase X older than threshold Y", so this index
-- becomes the hot path. Cheap to add now even though no reader exists yet.
CREATE INDEX IF NOT EXISTS "idx_research_workflow_phase"
    ON "research_workflows" ("phase");

-- Created-at scan — used by the future backfill script (Step 20) which must
-- enumerate in-flight projects without a workflow row in deterministic order.
CREATE INDEX IF NOT EXISTS "idx_research_workflow_created"
    ON "research_workflows" ("created_at");

-- Cascade delete: if a project is hard-deleted (retention worker), drop the
-- shadow row with it. Matches the @relation onDelete: Cascade in schema.prisma.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'research_workflows_research_project_id_fkey'
    ) THEN
        ALTER TABLE "research_workflows"
            ADD CONSTRAINT "research_workflows_research_project_id_fkey"
            FOREIGN KEY ("research_project_id")
            REFERENCES "research_projects"("id")
            ON DELETE CASCADE
            ON UPDATE CASCADE;
    END IF;
END $$;
