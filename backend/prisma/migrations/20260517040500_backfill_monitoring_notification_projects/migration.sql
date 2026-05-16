WITH candidates AS (
  SELECT
    id,
    COALESCE(
      NULLIF(data ->> 'researchProjectId', ''),
      NULLIF(data ->> 'research_project_id', '')
    )::UUID AS project_id
  FROM "notifications"
  WHERE "type" = 'monitoring_alert'
    AND "research_project_id" IS NULL
    AND COALESCE(
      NULLIF(data ->> 'researchProjectId', ''),
      NULLIF(data ->> 'research_project_id', '')
    ) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
)
UPDATE "notifications" AS notification
SET "research_project_id" = candidates.project_id
FROM candidates
JOIN "research_projects" AS project ON project.id = candidates.project_id
WHERE notification.id = candidates.id;
