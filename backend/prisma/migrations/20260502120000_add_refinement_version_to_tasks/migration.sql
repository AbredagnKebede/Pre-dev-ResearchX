-- Catch-up migration: adds research_tasks.refinement_version_id
--
-- Background: this column has existed in `schema.prisma` (and in dev DBs
-- created via `prisma db push`) for a long time, but no migration ever
-- recorded its addition. The Sprint 1 resilience-tier0 migration that
-- comes immediately after this one references it (partial unique index
-- `ux_tasks_refinement_unique` is conditional on `refinement_version_id`),
-- so without this catch-up `prisma migrate deploy` against a fresh DB fails
-- at `20260503000001_resilience_tier0` with `column refinement_version_id
-- does not exist`.
--
-- Idempotent: existing dev/staging DBs already have the column from
-- `db push`, so `IF NOT EXISTS` makes re-application a no-op.

ALTER TABLE "research_tasks"
  ADD COLUMN IF NOT EXISTS "refinement_version_id" UUID;

-- Lookup index for the refinement-by-version query path used in
-- refinement.processor.ts and the watchdog's stuck-version detection.
CREATE INDEX IF NOT EXISTS "idx_tasks_refinement_version"
  ON "research_tasks" ("refinement_version_id");

-- FK to report_versions. ON DELETE SET NULL matches the @relation in
-- schema.prisma — deleting a refinement version detaches its tasks rather
-- than cascading deletion of historical task rows.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'research_tasks_refinement_version_id_fkey'
    ) THEN
        ALTER TABLE "research_tasks"
            ADD CONSTRAINT "research_tasks_refinement_version_id_fkey"
            FOREIGN KEY ("refinement_version_id")
            REFERENCES "report_versions"("id")
            ON DELETE SET NULL
            ON UPDATE CASCADE;
    END IF;
END $$;
