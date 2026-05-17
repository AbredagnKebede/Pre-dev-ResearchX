-- Step 19 remediation: durable cleanup ledger and hard-delete lookup safety.

CREATE TABLE "retention_cleanup_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "idempotency_key" VARCHAR(255) NOT NULL,
    "job_id" VARCHAR(255),
    "mode" VARCHAR(20) NOT NULL,
    "subject_type" VARCHAR(30) NOT NULL,
    "subject_id" UUID NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'queued',
    "phase" VARCHAR(30) NOT NULL DEFAULT 'queued',
    "attempts_made" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "s3_keys_planned" JSONB,
    "s3_keys_deleted" INTEGER NOT NULL DEFAULT 0,
    "vectors_planned" JSONB,
    "vectors_deleted" INTEGER NOT NULL DEFAULT 0,
    "metadata" JSONB,
    "next_retry_at" TIMESTAMP(6),
    "started_at" TIMESTAMP(6),
    "completed_at" TIMESTAMP(6),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retention_cleanup_runs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "retention_cleanup_runs_idempotency_key_key"
    ON "retention_cleanup_runs"("idempotency_key");

CREATE INDEX "idx_retention_runs_status_retry"
    ON "retention_cleanup_runs"("status", "next_retry_at");

CREATE INDEX "idx_retention_runs_subject"
    ON "retention_cleanup_runs"("subject_type", "subject_id");

CREATE INDEX "idx_retention_runs_job"
    ON "retention_cleanup_runs"("job_id");

CREATE INDEX "idx_users_status_deleted_at"
    ON "users"("status", "deleted_at");

-- Keep schema and DB aligned for users who invited collaborators to other projects.
ALTER TABLE "team_members" DROP CONSTRAINT IF EXISTS "team_members_invited_by_fkey";
ALTER TABLE "team_members"
    ADD CONSTRAINT "team_members_invited_by_fkey"
    FOREIGN KEY ("invited_by") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
