ALTER TABLE "notifications"
ADD COLUMN "research_project_id" UUID;

CREATE INDEX "idx_notifications_project" ON "notifications"("research_project_id");

ALTER TABLE "notifications"
ADD CONSTRAINT "notifications_research_project_id_fkey"
FOREIGN KEY ("research_project_id")
REFERENCES "research_projects"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;
