-- AlterTable
ALTER TABLE "attachments" ADD COLUMN "updated_at" TIMESTAMP(6) NOT NULL DEFAULT NOW();

-- Remove the default after setting values for existing rows
-- This ensures Prisma's @updatedAt behavior works correctly going forward
ALTER TABLE "attachments" ALTER COLUMN "updated_at" DROP DEFAULT;
