ALTER TABLE "report_versions"
  ADD COLUMN "synthesis_prompt_version" VARCHAR(64),
  ADD COLUMN "synthesis_schema_version" VARCHAR(64);

UPDATE "report_versions"
SET
  "synthesis_prompt_version" = 'legacy-unversioned-prompt',
  "synthesis_schema_version" = 'legacy-unversioned-schema'
WHERE "markdown_content" IS NOT NULL;
