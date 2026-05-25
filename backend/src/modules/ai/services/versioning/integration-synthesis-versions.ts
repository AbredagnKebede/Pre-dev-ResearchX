/**
 * Version constants for synthesis/report generation provenance.
 *
 * Bump the prompt version when prompts in `integration-ai-prompts.ts` change
 * report meaning. Bump the schema version when synthesis/benchmark output
 * contracts change. Workers import these constants so cache keys and DB
 * provenance stay aligned across backend and worker builds.
 */
export const INTEGRATION_AI_PROMPT_VERSION = 'integration-synthesis-prompt-v1';
export const INTEGRATION_AI_OUTPUT_SCHEMA_VERSION =
  'integration-synthesis-schema-v1';

export const INTEGRATION_AI_VERSION_METADATA = {
  promptVersion: INTEGRATION_AI_PROMPT_VERSION,
  schemaVersion: INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
} as const;
