import { LLMProviderPolicy } from './llm-provider-policy';

describe('LLMProviderPolicy', () => {
  it('parses provider chain, allowlist, and denylist deterministically', () => {
    const policy = new LLMProviderPolicy({
      LLM_PROVIDER_CHAIN: 'openrouter, google, openrouter, groq',
      LLM_PROVIDERS_ALLOWED: 'google,openrouter',
      LLM_PROVIDERS_DENIED: 'google',
      LLM_AUDIT_REDACTION_ENABLED: 'false',
    } as NodeJS.ProcessEnv);

    expect(policy.getProviderChain()).toEqual(['openrouter', 'google', 'groq']);
    expect(policy.evaluateProvider('openrouter')).toEqual({ allowed: true });
    expect(policy.evaluateProvider('google')).toEqual({
      allowed: false,
      reason: 'provider_denied',
    });
    expect(policy.evaluateProvider('groq')).toEqual({
      allowed: false,
      reason: 'provider_not_allowed',
    });
    expect(policy.snapshot().audit_redaction_enabled).toBe(false);
    expect(policy.capResponseCacheTtlSeconds(120)).toBe(120);
  });

  it('flags providers outside the configured chain', () => {
    const policy = new LLMProviderPolicy({
      LLM_PROVIDER_CHAIN: 'google',
    } as NodeJS.ProcessEnv);

    expect(policy.evaluateProvider('openrouter')).toEqual({
      allowed: false,
      reason: 'provider_not_in_chain',
    });
  });

  it('rejects unsupported provider names instead of silently widening vendor scope', () => {
    expect(
      () =>
        new LLMProviderPolicy({
          LLM_PROVIDER_CHAIN: 'google,unknown-ai',
        } as NodeJS.ProcessEnv)
    ).toThrow(/unsupported LLM provider/);
  });

  it('rejects empty configured lists and invalid retention values', () => {
    expect(
      () =>
        new LLMProviderPolicy({
          LLM_PROVIDER_CHAIN: ',,,',
        } as NodeJS.ProcessEnv)
    ).toThrow(/must include at least one/);

    expect(
      () =>
        new LLMProviderPolicy({
          LLM_RESPONSE_CACHE_MAX_TTL_SECONDS: '-1',
        } as NodeJS.ProcessEnv)
    ).toThrow(/Invalid non-negative integer/);
  });

  it('builds metadata-only audit records without raw prompts or identifiers', () => {
    const policy = new LLMProviderPolicy({
      LLM_RESPONSE_CACHE_MAX_TTL_SECONDS: '90',
    } as NodeJS.ProcessEnv);

    const audit = policy.buildAuditMetadata({
      params: {
        messages: [
          { role: 'system', content: 'system prompt' },
          {
            role: 'user',
            content:
              'Email founder@example.com with sk-secret-token-1234567890',
          },
        ],
        research_project_id: 'project-123',
        tenant_id: 'tenant-456',
        traceparent: '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01',
      },
      selectedProvider: 'google',
      selectedModel: 'gemini-test',
      structuredOutputMode: 'json_schema',
      cacheHit: false,
      responseCacheTtlSeconds: 90,
    });

    expect(audit).toMatchObject({
      policy_version: 'llm-provider-privacy-v1',
      selected_provider: 'google',
      selected_model: 'gemini-test',
      input_message_count: 2,
      raw_prompt_logging_enabled: false,
      response_cache_ttl_seconds: 90,
      retention: expect.objectContaining({
        raw_prompt_logs: 'disabled',
        raw_output_logs: 'disabled',
        provider_audit: 'metadata_only',
      }),
    });
    expect(audit.research_project_id_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(audit.tenant_id_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(audit)).not.toContain('founder@example.com');
    expect(JSON.stringify(audit)).not.toContain('sk-secret-token');
    expect(JSON.stringify(audit)).not.toContain('project-123');
    expect(JSON.stringify(audit)).not.toContain('tenant-456');
  });

  it('redacts provider error messages before they reach logs', () => {
    const policy = new LLMProviderPolicy({} as NodeJS.ProcessEnv);

    expect(
      policy.sanitizeProviderError(
        'upstream echoed email founder@example.com and api_key=abcdef1234567890'
      )
    ).toBe('upstream echoed email [REDACTED_EMAIL] and [REDACTED_SECRET]');
  });
});
