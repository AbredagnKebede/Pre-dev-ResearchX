import {
  attachAttemptMetadata,
  buildAgentAttemptMetadata,
  sha256Canonical,
} from './attempt-metadata';

describe('attempt metadata', () => {
  it('hashes equivalent objects deterministically regardless of key order', () => {
    expect(sha256Canonical({ b: 2, a: { d: 4, c: 3 } })).toBe(
      sha256Canonical({ a: { c: 3, d: 4 }, b: 2 }),
    );
    expect(sha256Canonical({ a: ['one', 'two'] })).not.toBe(
      sha256Canonical({ a: ['two', 'one'] }),
    );
  });

  it('builds complete final-attempt metadata from LLM input and output', () => {
    const metadata = buildAgentAttemptMetadata({
      agentId: 'engineering_ai',
      messages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'user' },
      ],
      params: {
        temperature: 0.3,
        max_tokens: 8000,
        response_format: { type: 'json_object' },
      },
      response: {
        content: '{"answer":"yes"}',
        provider: 'openai',
        model: 'gpt-test',
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
        structured_output_mode: 'json_object',
        llm_audit: {
          policy_version: 'llm-provider-privacy-v1',
          provider_chain: ['openai'],
          allowed_providers: 'chain',
          denied_providers: [],
          audit_redaction_enabled: true,
          raw_prompt_logging_enabled: false,
          response_cache_max_ttl_seconds: 3600,
          retention: {
            raw_prompt_logs: 'disabled',
            raw_output_logs: 'disabled',
            response_cache: 'ttl_capped_in_process',
            provider_audit: 'metadata_only',
          },
          selected_provider: 'openai',
          selected_model: 'gpt-test',
          research_project_id_hash: 'c'.repeat(64),
          tenant_id_hash: null,
          trace_context: null,
          input_message_count: 2,
          input_character_count: 10,
          structured_output_mode: 'json_object',
          cache_hit: false,
          response_cache_ttl_seconds: null,
        },
      },
      parsedOutput: { answer: 'yes' },
      markdownReport: '## Answer',
      retrievalPolicyVersion: 'retrieval-v1',
      retrievalQueryFingerprint: 'query-hash',
    });

    expect(metadata).toMatchObject({
      prompt_version: 'engineering-prompt-v1',
      schema_version: 'engineering-schema-v1',
      retrieval_policy_version: 'retrieval-v1',
      retrieval_query_fingerprint: 'query-hash',
      provider: 'openai',
      model: 'gpt-test',
      structured_output_mode: 'json_object',
      llm_audit: expect.objectContaining({
        policy_version: 'llm-provider-privacy-v1',
        selected_provider: 'openai',
      }),
    });
    expect(metadata.input_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(metadata.output_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('records `key_id` on metadata when the response carries one (pool path)', () => {
    const metadata = buildAgentAttemptMetadata({
      agentId: 'engineering_ai',
      messages: [{ role: 'user', content: 'hi' }],
      params: { temperature: 0.3 },
      response: {
        content: 'ok',
        provider: 'google',
        model: 'gemini-1.5-flash',
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
        key_id: 'abc12345',
      },
      parsedOutput: {},
      markdownReport: '',
    });
    expect(metadata.key_id).toBe('abc12345');
  });

  it('leaves `key_id` undefined on the legacy single-client path', () => {
    const metadata = buildAgentAttemptMetadata({
      agentId: 'engineering_ai',
      messages: [{ role: 'user', content: 'hi' }],
      params: { temperature: 0.3 },
      response: {
        content: 'ok',
        provider: 'google',
        model: 'gemini-1.5-flash',
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      },
      parsedOutput: {},
      markdownReport: '',
    });
    expect(metadata.key_id).toBeUndefined();
  });

  it('does NOT include `key_id` in input_hash or output_hash (§6.4 invariant)', () => {
    // This is the hard invariant: changing the leased key must never change
    // the canonical hash of a report version. Otherwise rolling back a
    // report becomes impossible the moment the keypool is enabled.
    const baseArgs = {
      agentId: 'engineering_ai',
      messages: [{ role: 'user' as const, content: 'identical' }],
      params: { temperature: 0.3 },
      parsedOutput: { ans: 'same' },
      markdownReport: '## Same',
    };

    const withoutKey = buildAgentAttemptMetadata({
      ...baseArgs,
      response: {
        content: 'ok',
        provider: 'google',
        model: 'gemini-1.5-flash',
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      },
    });
    const withKey = buildAgentAttemptMetadata({
      ...baseArgs,
      response: {
        content: 'ok',
        provider: 'google',
        model: 'gemini-1.5-flash',
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
        key_id: 'abc12345',
      },
    });

    expect(withKey.input_hash).toBe(withoutKey.input_hash);
    expect(withKey.output_hash).toBe(withoutKey.output_hash);
    expect(withKey.key_id).toBe('abc12345');
    expect(withoutKey.key_id).toBeUndefined();
  });

  it('attaches metadata without dropping existing result data', () => {
    const attached = attachAttemptMetadata(
      { finding: 'high demand' },
      {
        prompt_version: 'engineering-prompt-v1',
        schema_version: 'engineering-schema-v1',
        retrieval_policy_version: null,
        retrieval_query_fingerprint: null,
        provider: 'openai',
        model: 'gpt-test',
        structured_output_mode: 'json_object',
        input_hash: 'a'.repeat(64),
        output_hash: 'b'.repeat(64),
      },
    );

    expect(attached.finding).toBe('high demand');
    expect(attached.attempt_metadata.output_hash).toBe('b'.repeat(64));
  });
});
