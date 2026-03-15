-- Step 12: durable workflow-step ownership for the research pipeline.
--
-- The table is safe to deploy before cutover. Shadow-mode writers can populate
-- it without changing existing research_project/research_task/report_version
-- compatibility states.

CREATE TABLE IF NOT EXISTS "workflow_steps" (
    "id"                 UUID         NOT NULL,
    "workflow_id"        UUID         NOT NULL,
    "step_type"          VARCHAR(50)  NOT NULL,
    "step_key"           VARCHAR(255) NOT NULL,
    "status"             VARCHAR(30)  NOT NULL DEFAULT 'pending',
    "attempts_made"      INTEGER      NOT NULL DEFAULT 0,
    "max_attempts"       INTEGER      NOT NULL DEFAULT 1,
    "current_job_id"     VARCHAR(255),
    "input_checksum"     VARCHAR(64),
    "output_checksum"    VARCHAR(64),
    "last_heartbeat_at"  TIMESTAMP(6),
    "failure_code"       VARCHAR(100),
    "failure_message"    TEXT,
    "metadata"           JSONB,
    "version"            INTEGER      NOT NULL DEFAULT 0,
    "created_at"         TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"         TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_steps_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "workflow_steps_workflow_id_step_type_step_key_key"
    ON "workflow_steps" ("workflow_id", "step_type", "step_key");

CREATE INDEX IF NOT EXISTS "idx_workflow_steps_status_heartbeat"
    ON "workflow_steps" ("status", "last_heartbeat_at");

CREATE INDEX IF NOT EXISTS "idx_workflow_steps_type_status"
    ON "workflow_steps" ("step_type", "status");

CREATE INDEX IF NOT EXISTS "idx_workflow_steps_current_job"
    ON "workflow_steps" ("current_job_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'workflow_steps_workflow_id_fkey'
    ) THEN
        ALTER TABLE "workflow_steps"
            ADD CONSTRAINT "workflow_steps_workflow_id_fkey"
            FOREIGN KEY ("workflow_id")
            REFERENCES "research_workflows"("id")
            ON DELETE CASCADE
            ON UPDATE CASCADE;
    END IF;
END $$;
