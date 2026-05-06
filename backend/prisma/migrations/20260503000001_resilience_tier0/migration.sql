-- Resilience Tier 0 migration
-- Fixes: 7.1 (stalled-job CAS), 7.4 (refinement uniqueness), 7.6 (project sub-states)

-- =========================================================================
-- Fix 7.1: Stalled-job claim/reclaim — add CAS fields to research_tasks
-- =========================================================================

ALTER TABLE research_tasks
  ADD COLUMN IF NOT EXISTS version        INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attempts_made  INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_job_id VARCHAR(255);

-- =========================================================================
-- Fix 7.4: Refinement task uniqueness — prevent duplicate rows on retry
-- =========================================================================

-- Partial unique index: refinement tasks scoped to (project, version, taskId)
CREATE UNIQUE INDEX IF NOT EXISTS ux_tasks_refinement_unique
  ON research_tasks (research_project_id, refinement_version_id, task_id)
  WHERE refinement_version_id IS NOT NULL;

-- Partial unique index: initial-run tasks scoped to (project, taskId)
CREATE UNIQUE INDEX IF NOT EXISTS ux_tasks_initial_unique
  ON research_tasks (research_project_id, task_id)
  WHERE refinement_version_id IS NULL;

-- =========================================================================
-- Fix 7.6: Project sub-states — add synthesizing / rendering to the
--          valid status values.  The VARCHAR(50) column already accommodates
--          these; the comment on the column is updated for documentation.
-- =========================================================================

-- No DDL change required — status is a plain VARCHAR(50).
-- State-machine code is updated to accept the new values.
-- Watchdog thresholds for the new phases are handled in application code.

-- Update column comment to reflect new valid values
COMMENT ON COLUMN research_projects.status IS
  'submitted | queued | processing | synthesizing | rendering | refining | completed | failed';
