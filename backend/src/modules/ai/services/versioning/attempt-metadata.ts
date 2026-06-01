import { createHash } from 'crypto';
import type {
  ChatMessage,
  ChatParams,
  ChatResponse,
  LLMAuditMetadata,
} from '../../llm/types/llm.types';
import {
  getPromptVersion,
  getSchemaVersion,
} from './agent-prompt-schema-versions';
import type { QualityFindingType } from '../../agents/quality/quality-scorer';

export interface RepairAttemptMetadata {
  attempt: number;
  kind: 'parse_validation' | 'quality';
  findings: Array<{
    type: QualityFindingType | 'parse_validation';
    path: string;
    message: string;
  }>;
}

export interface AttemptMetadata {
  prompt_version: string;
  schema_version: string;
  retrieval_policy_version: string | null;
  retrieval_query_fingerprint: string | null;
  provider: string;
  model: string;
  structured_output_mode: string;
  input_hash: string;
  output_hash: string;
  llm_audit?: LLMAuditMetadata;
  repair_attempts?: RepairAttemptMetadata[];
  /**
   * SHA-256 prefix of the API key that produced this attempt — informational
   * only. Strictly NOT part of `input_hash` or `output_hash` (see §6.4 of the
   * multi-key rotation architecture): including it would invalidate every
   * report version produced before the pool was enabled, breaking forensic
   * comparability. Populated only when the request was leased through the
   * key pool.
   */
  key_id?: string;
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);

  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
  }
  return sorted;
}

export function sha256Canonical(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(value)))
    .digest('hex');
}

export function buildAgentAttemptMetadata(args: {
  agentId: string;
  messages: ChatMessage[];
  params: Pick<
    ChatParams,
    'temperature' | 'max_tokens' | 'response_format' | 'tools' | 'tool_choice'
  >;
  response: ChatResponse;
  parsedOutput: Record<string, unknown>;
  markdownReport: string;
  retrievalPolicyVersion?: string | null;
  retrievalQueryFingerprint?: string | null;
  repairAttempts?: RepairAttemptMetadata[];
}): AttemptMetadata {
  const metadata: AttemptMetadata = {
    prompt_version: getPromptVersion(args.agentId),
    schema_version: getSchemaVersion(args.agentId),
    retrieval_policy_version: args.retrievalPolicyVersion ?? null,
    retrieval_query_fingerprint: args.retrievalQueryFingerprint ?? null,
    provider: args.response.provider,
    model: args.response.model,
    structured_output_mode: args.response.structured_output_mode ?? 'none',
    input_hash: sha256Canonical({
      agentId: args.agentId,
      messages: args.messages,
      params: args.params,
      retrievalPolicyVersion: args.retrievalPolicyVersion ?? null,
      retrievalQueryFingerprint: args.retrievalQueryFingerprint ?? null,
    }),
    output_hash: sha256Canonical({
      parsedOutput: args.parsedOutput,
      markdownReport: args.markdownReport,
    }),
  };

  if (args.response.llm_audit) {
    metadata.llm_audit = args.response.llm_audit;
  }

  if (args.repairAttempts?.length) {
    metadata.repair_attempts = args.repairAttempts;
  }

  if (args.response.key_id) {
    metadata.key_id = args.response.key_id;
  }

  return metadata;
}

export function attachAttemptMetadata<T extends Record<string, unknown>>(
  resultData: T,
  metadata: AttemptMetadata
): T & { attempt_metadata: AttemptMetadata } {
  return {
    ...resultData,
    attempt_metadata: metadata,
  };
}
