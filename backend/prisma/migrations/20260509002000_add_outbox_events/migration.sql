CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "idempotency_key" VARCHAR(255) NOT NULL,
    "aggregate_type" VARCHAR(100),
    "aggregate_id" UUID,
    "event_type" VARCHAR(255) NOT NULL,
    "payload" JSONB NOT NULL,
    "metadata" JSONB,
    "status" VARCHAR(30) NOT NULL DEFAULT 'pending',
    "attempts_made" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(6),
    "last_error" TEXT,
    "published_at" TIMESTAMP(6),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ux_outbox_events_idempotency_key"
    ON "outbox_events" ("idempotency_key");

CREATE INDEX "idx_outbox_events_status_next_attempt"
    ON "outbox_events" ("status", "next_attempt_at")
    WHERE "status" IN ('pending', 'failed');

CREATE INDEX "idx_outbox_events_status_updated"
    ON "outbox_events" ("status", "updated_at")
    WHERE "status" = 'publishing';

CREATE INDEX "idx_outbox_events_created"
    ON "outbox_events" ("created_at");

CREATE INDEX "idx_outbox_events_aggregate"
    ON "outbox_events" ("aggregate_type", "aggregate_id");
