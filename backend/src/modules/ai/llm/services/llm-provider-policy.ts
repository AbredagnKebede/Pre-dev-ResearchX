import { createHash } from 'crypto';
import type {
  ChatParams,
  LLMProviderName,
  LLMAuditMetadata,
  StructuredOutputMode,
} from '../types/llm.types';
import {
  redactForLogs,
  redactSensitiveText,
} from '../../safety/safety-redaction';

export const LLM_PROVIDER_POLICY_VERSION = 'llm-provider-privacy-v1';

const DEFAULT_PROVIDER_CHAIN: LLMProviderName[] = [
  'google',
  'groq',
  'openrouter',
];
const ALL_PROVIDER_NAMES: LLMProviderName[] = [
  'openai',
  'anthropic',
  'google',
  'groq',
  'openrouter',
];
const DEFAULT_CACHE_MAX_TTL_SECONDS = 3600;

export type ProviderPolicyDenyReason =
  | 'provider_not_in_chain'
  | 'provider_not_allowed'
  | 'provider_denied';

export interface ProviderPolicyDecision {
  allowed: boolean;
  reason?: ProviderPolicyDenyReason;
}

export interface LLMProviderPolicySnapshot {
  policy_version: typeof LLM_PROVIDER_POLICY_VERSION;
  provider_chain: LLMProviderName[];
  allowed_providers: LLMProviderName[] | 'chain';
  denied_providers: LLMProviderName[];
  audit_redaction_enabled: boolean;
  raw_prompt_logging_enabled: false;
  response_cache_max_ttl_seconds: number;
  retention: {
    raw_prompt_logs: 'disabled';
    raw_output_logs: 'disabled';
    response_cache: 'ttl_capped_in_process';
    provider_audit: 'metadata_only';
  };
}

function parseBoolean(
  value: string | undefined,
  defaultValue: boolean
): boolean {
  if (value === undefined || value.trim() === '') return defaultValue;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function parsePositiveInteger(
  value: string | undefined,
  defaultValue: number
): number {
  if (value === undefined || value.trim() === '') return defaultValue;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid non-negative integer value: ${value}`);
  }
  return parsed;
}

function parseProviderList(
  value: string | undefined,
  fallback: LLMProviderName[],
  envName: string
): LLMProviderName[] {
  const raw = value?.trim();
  if (!raw) return [...fallback];

  const providers: LLMProviderName[] = [];
  for (const token of raw.split(',')) {
    const normalized = token.trim().toLowerCase();
    if (!normalized) continue;
    if (!ALL_PROVIDER_NAMES.includes(normalized as LLMProviderName)) {
      throw new Error(
        `${envName} contains unsupported LLM provider "${token.trim()}"`
      );
    }
    const provider = normalized as LLMProviderName;
    if (!providers.includes(provider)) providers.push(provider);
  }

  if (providers.length === 0) {
    throw new Error(`${envName} must include at least one LLM provider`);
  }
  return providers;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export class LLMProviderPolicy {
  private readonly providerChain: LLMProviderName[];
  private readonly allowedProviders: LLMProviderName[];
  private readonly deniedProviders: LLMProviderName[];
  private readonly auditRedactionEnabled: boolean;
  private readonly responseCacheMaxTtlSeconds: number;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.providerChain = parseProviderList(
      env.LLM_PROVIDER_CHAIN,
      DEFAULT_PROVIDER_CHAIN,
      'LLM_PROVIDER_CHAIN'
    );
    this.allowedProviders = parseProviderList(
      env.LLM_PROVIDERS_ALLOWED,
      [],
      'LLM_PROVIDERS_ALLOWED'
    );
    this.deniedProviders = parseProviderList(
      env.LLM_PROVIDERS_DENIED,
      [],
      'LLM_PROVIDERS_DENIED'
    );
    this.auditRedactionEnabled = parseBoolean(
      env.LLM_AUDIT_REDACTION_ENABLED,
      true
    );
    this.responseCacheMaxTtlSeconds = parsePositiveInteger(
      env.LLM_RESPONSE_CACHE_MAX_TTL_SECONDS,
      DEFAULT_CACHE_MAX_TTL_SECONDS
    );
  }

  getProviderChain(): LLMProviderName[] {
    return [...this.providerChain];
  }

  evaluateProvider(provider: LLMProviderName): ProviderPolicyDecision {
    if (!this.providerChain.includes(provider)) {
      return { allowed: false, reason: 'provider_not_in_chain' };
    }
    if (this.deniedProviders.includes(provider)) {
      return { allowed: false, reason: 'provider_denied' };
    }
    if (
      this.allowedProviders.length > 0 &&
      !this.allowedProviders.includes(provider)
    ) {
      return { allowed: false, reason: 'provider_not_allowed' };
    }
    return { allowed: true };
  }

  capResponseCacheTtlSeconds(requestedTtlSeconds: number | undefined): number {
    const requested = requestedTtlSeconds ?? DEFAULT_CACHE_MAX_TTL_SECONDS;
    return Math.min(requested, this.responseCacheMaxTtlSeconds);
  }

  sanitizeProviderError(message: string): string {
    return redactSensitiveText(message).slice(0, 500);
  }

  snapshot(): LLMProviderPolicySnapshot {
    return {
      policy_version: LLM_PROVIDER_POLICY_VERSION,
      provider_chain: [...this.providerChain],
      allowed_providers:
        this.allowedProviders.length > 0 ? [...this.allowedProviders] : 'chain',
      denied_providers: [...this.deniedProviders],
      audit_redaction_enabled: this.auditRedactionEnabled,
      raw_prompt_logging_enabled: false,
      response_cache_max_ttl_seconds: this.responseCacheMaxTtlSeconds,
      retention: {
        raw_prompt_logs: 'disabled',
        raw_output_logs: 'disabled',
        response_cache: 'ttl_capped_in_process',
        provider_audit: 'metadata_only',
      },
    };
  }

  buildAuditMetadata(args: {
    params: ChatParams;
    selectedProvider: LLMProviderName;
    selectedModel: string;
    structuredOutputMode?: StructuredOutputMode;
    cacheHit: boolean;
    responseCacheTtlSeconds?: number;
  }): LLMAuditMetadata {
    const inputCharacterCount = args.params.messages.reduce(
      (sum, message) => sum + message.content.length,
      0
    );

    return {
      ...this.snapshot(),
      selected_provider: args.selectedProvider,
      selected_model: args.selectedModel,
      research_project_id_hash: args.params.research_project_id
        ? sha256(args.params.research_project_id)
        : null,
      tenant_id_hash: args.params.tenant_id
        ? sha256(args.params.tenant_id)
        : null,
      trace_context: args.params.traceparent ?? null,
      input_message_count: args.params.messages.length,
      input_character_count: inputCharacterCount,
      structured_output_mode: args.structuredOutputMode ?? null,
      cache_hit: args.cacheHit,
      response_cache_ttl_seconds: args.responseCacheTtlSeconds ?? null,
    };
  }

  redactAuditMetadata(metadata: LLMAuditMetadata): LLMAuditMetadata {
    return this.auditRedactionEnabled ? redactForLogs(metadata) : metadata;
  }
}
