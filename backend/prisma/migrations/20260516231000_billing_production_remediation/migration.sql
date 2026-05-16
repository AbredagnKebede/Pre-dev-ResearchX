-- Production billing remediation: durable customers, atomic usage counters,
-- audit trail, webhook replay metadata, and subscription invariants.

CREATE TABLE "billing_customers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "provider" VARCHAR(50) NOT NULL DEFAULT 'stripe',
  "stripe_customer_id" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "billing_customers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "billing_customers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "billing_customers_user_id_key" ON "billing_customers"("user_id");
CREATE UNIQUE INDEX "billing_customers_stripe_customer_id_key" ON "billing_customers"("stripe_customer_id");
CREATE INDEX "idx_billing_customers_provider" ON "billing_customers"("provider");

INSERT INTO "billing_customers" ("user_id", "provider", "stripe_customer_id", "created_at", "updated_at")
SELECT DISTINCT ON ("user_id")
  "user_id",
  'stripe',
  "stripe_customer_id",
  COALESCE("created_at", CURRENT_TIMESTAMP),
  CURRENT_TIMESTAMP
FROM "subscriptions"
WHERE "stripe_customer_id" IS NOT NULL
ORDER BY "user_id", "created_at" DESC;

CREATE TABLE "usage_counters" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "resource" VARCHAR(80) NOT NULL,
  "scope_key" VARCHAR(255) NOT NULL,
  "period_key" VARCHAR(32) NOT NULL,
  "used" INTEGER NOT NULL DEFAULT 0,
  "limit_value" INTEGER NOT NULL,
  "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "usage_counters_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "usage_counters_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ux_usage_counter_scope" ON "usage_counters"("user_id", "resource", "scope_key", "period_key");
CREATE INDEX "idx_usage_counters_user_resource" ON "usage_counters"("user_id", "resource");

CREATE TABLE "billing_audit_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "actor_user_id" UUID,
  "subscription_id" UUID,
  "stripe_event_id" VARCHAR(255),
  "source" VARCHAR(50) NOT NULL,
  "action" VARCHAR(100) NOT NULL,
  "old_tier" VARCHAR(50),
  "new_tier" VARCHAR(50),
  "old_status" VARCHAR(50),
  "new_status" VARCHAR(50),
  "metadata" JSONB,
  "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "billing_audit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "billing_audit_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "billing_audit_events_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_billing_audit_user_created" ON "billing_audit_events"("user_id", "created_at");
CREATE INDEX "idx_billing_audit_subscription" ON "billing_audit_events"("subscription_id");
CREATE INDEX "idx_billing_audit_stripe_event" ON "billing_audit_events"("stripe_event_id");

ALTER TABLE "stripe_events"
  ADD COLUMN "status" VARCHAR(30) NOT NULL DEFAULT 'received',
  ADD COLUMN "processing_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "last_attempt_at" TIMESTAMP(6),
  ADD COLUMN "replayed_at" TIMESTAMP(6),
  ADD COLUMN "replayed_by" UUID;

UPDATE "stripe_events"
SET "status" = CASE
  WHEN "processed_at" IS NOT NULL THEN 'processed'
  WHEN "processing_error" IS NOT NULL THEN 'failed'
  ELSE 'received'
END;

CREATE INDEX "idx_stripe_events_status_received" ON "stripe_events"("status", "received_at");

CREATE UNIQUE INDEX "ux_subscriptions_one_active_paid_per_user"
  ON "subscriptions"("user_id")
  WHERE "tier" <> 'free' AND "status" IN ('active', 'trialing', 'trial');

CREATE UNIQUE INDEX "ux_subscriptions_one_pending_checkout_per_user"
  ON "subscriptions"("user_id")
  WHERE "status" = 'checkout_pending';
