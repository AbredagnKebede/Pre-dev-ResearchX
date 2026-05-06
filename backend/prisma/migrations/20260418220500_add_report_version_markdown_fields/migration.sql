-- AlterTable
ALTER TABLE "report_versions"
ADD COLUMN "markdown_content" TEXT,
ADD COLUMN "markdown_checksum_sha256" VARCHAR(64);
