-- Step 18 monitoring hardening: normalized target state and alert idempotency.

ALTER TABLE "monitoring_alerts"
  ADD COLUMN "fingerprint" VARCHAR(64),
  ADD COLUMN "metadata" JSONB NOT NULL DEFAULT '{}';

CREATE UNIQUE INDEX "ux_monitoring_alert_project_fingerprint"
  ON "monitoring_alerts"("research_project_id", "fingerprint");

CREATE TABLE "monitoring_targets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "monitoring_config_id" UUID NOT NULL,
  "research_project_id" UUID NOT NULL,
  "type" VARCHAR(50) NOT NULL,
  "value" TEXT NOT NULL,
  "normalized_value" VARCHAR(500) NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "last_scrape_at" TIMESTAMP(6),
  "last_success_at" TIMESTAMP(6),
  "last_failure_at" TIMESTAMP(6),
  "failure_count" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "last_content_hash" VARCHAR(64),
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "monitoring_targets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "monitoring_targets_monitoring_config_id_fkey"
    FOREIGN KEY ("monitoring_config_id") REFERENCES "monitoring_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "monitoring_targets_research_project_id_fkey"
    FOREIGN KEY ("research_project_id") REFERENCES "research_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ux_monitoring_target_config_type_value"
  ON "monitoring_targets"("monitoring_config_id", "type", "normalized_value");
CREATE INDEX "idx_monitoring_targets_project_type"
  ON "monitoring_targets"("research_project_id", "type");
CREATE INDEX "idx_monitoring_targets_enabled"
  ON "monitoring_targets"("enabled");
