export type VersionedPromptId =
  | 'project_manager_ai'
  | 'quality_judge'
  | 'market_intelligence_ai'
  | 'consumer_psychology_ai'
  | 'engineering_ai'
  | 'legal_policy_ai'
  | 'finance_ai'
  | 'marketing_ai'
  | 'risk_analysis_ai'
  | 'osint_ai'
  | 'backup_agent';

export const AGENT_PROMPT_VERSIONS: Record<VersionedPromptId, string> = {
  project_manager_ai: 'project-manager-prompt-v1',
  quality_judge: 'quality-judge-prompt-v1',
  market_intelligence_ai: 'market-intelligence-prompt-v1',
  consumer_psychology_ai: 'consumer-psychology-prompt-v1',
  engineering_ai: 'engineering-prompt-v1',
  legal_policy_ai: 'legal-policy-prompt-v1',
  finance_ai: 'finance-prompt-v1',
  marketing_ai: 'marketing-prompt-v1',
  risk_analysis_ai: 'risk-analysis-prompt-v1',
  osint_ai: 'osint-prompt-v1',
  backup_agent: 'backup-agent-prompt-v1',
};

export const AGENT_SCHEMA_VERSIONS: Record<VersionedPromptId, string> = {
  project_manager_ai: 'project-manager-schema-v1',
  quality_judge: 'quality-judge-schema-v1',
  market_intelligence_ai: 'market-intelligence-schema-v1',
  consumer_psychology_ai: 'consumer-psychology-schema-v1',
  engineering_ai: 'engineering-schema-v1',
  legal_policy_ai: 'legal-policy-schema-v1',
  finance_ai: 'finance-schema-v1',
  marketing_ai: 'marketing-schema-v1',
  risk_analysis_ai: 'risk-analysis-schema-v1',
  osint_ai: 'osint-schema-v1',
  backup_agent: 'backup-agent-schema-v1',
};

export const VERSIONED_EXPERT_AGENT_IDS = [
  'market_intelligence_ai',
  'consumer_psychology_ai',
  'engineering_ai',
  'legal_policy_ai',
  'finance_ai',
  'marketing_ai',
  'risk_analysis_ai',
  'osint_ai',
  'backup_agent',
] as const;

export function getPromptVersion(id: string): string {
  return AGENT_PROMPT_VERSIONS[id as VersionedPromptId] ?? `${id}-prompt-v1`;
}

export function getSchemaVersion(id: string): string {
  return AGENT_SCHEMA_VERSIONS[id as VersionedPromptId] ?? `${id}-schema-v1`;
}
