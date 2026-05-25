import {
  INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
  INTEGRATION_AI_PROMPT_VERSION,
  INTEGRATION_AI_VERSION_METADATA,
} from './integration-synthesis-versions';

describe('integration synthesis versions', () => {
  it('exports non-empty prompt and schema versions for report provenance', () => {
    expect(INTEGRATION_AI_PROMPT_VERSION).toMatch(
      /^integration-synthesis-prompt-v\d+$/
    );
    expect(INTEGRATION_AI_OUTPUT_SCHEMA_VERSION).toMatch(
      /^integration-synthesis-schema-v\d+$/
    );
    expect(INTEGRATION_AI_VERSION_METADATA).toEqual({
      promptVersion: INTEGRATION_AI_PROMPT_VERSION,
      schemaVersion: INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
    });
  });
});
