-- Step 16: benchmark scores are report-version scoped.
-- Existing project-scoped rows are attached to the latest report version for
-- that project so historical rows stop being overwritten by refinements.

ALTER TABLE "benchmark_scores"
  ADD COLUMN "report_version_id" UUID;

WITH latest_report_versions AS (
  SELECT DISTINCT ON ("research_project_id")
    "id",
    "research_project_id"
  FROM "report_versions"
  ORDER BY "research_project_id", "version_number" DESC, "created_at" DESC
)
UPDATE "benchmark_scores" AS bs
SET "report_version_id" = latest_report_versions."id"
FROM latest_report_versions
WHERE latest_report_versions."research_project_id" = bs."research_project_id";

DELETE FROM "benchmark_scores"
WHERE "report_version_id" IS NULL;

DROP INDEX IF EXISTS "benchmark_scores_research_project_id_key";

ALTER TABLE "benchmark_scores"
  ALTER COLUMN "report_version_id" SET NOT NULL;

ALTER TABLE "benchmark_scores"
  ADD CONSTRAINT "benchmark_scores_report_version_id_fkey"
  FOREIGN KEY ("report_version_id")
  REFERENCES "report_versions"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

CREATE UNIQUE INDEX "benchmark_scores_report_version_id_key"
  ON "benchmark_scores"("report_version_id");

CREATE INDEX "idx_benchmark_report_version"
  ON "benchmark_scores"("report_version_id");
