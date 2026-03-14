ALTER TABLE "research_projects"
  ADD COLUMN "safety_metadata" JSONB;

ALTER TABLE "research_tasks"
  ADD COLUMN "safety_metadata" JSONB;

ALTER TABLE "report_versions"
  ADD COLUMN "safety_metadata" JSONB;
