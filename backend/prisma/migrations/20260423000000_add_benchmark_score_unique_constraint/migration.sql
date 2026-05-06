-- Deduplicate existing benchmark scores before adding unique constraint.
-- Keep the most recent row per project, delete the rest.
DELETE FROM benchmark_scores
WHERE id NOT IN (
  SELECT DISTINCT ON (research_project_id) id
  FROM benchmark_scores
  ORDER BY research_project_id, created_at DESC
);

-- CreateIndex
CREATE UNIQUE INDEX "benchmark_scores_research_project_id_key" ON "benchmark_scores"("research_project_id");
