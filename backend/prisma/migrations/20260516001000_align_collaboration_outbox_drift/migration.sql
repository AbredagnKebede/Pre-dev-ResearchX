-- AlterTable
ALTER TABLE "outbox_events" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "workflow_steps" ALTER COLUMN "updated_at" DROP DEFAULT;

-- Rebuild existing partial indexes as full indexes to match schema.prisma.
DROP INDEX IF EXISTS "idx_outbox_events_status_next_attempt";
DROP INDEX IF EXISTS "idx_outbox_events_status_updated";

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_outbox_events_status_next_attempt" ON "outbox_events"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_outbox_events_status_updated" ON "outbox_events"("status", "updated_at");

