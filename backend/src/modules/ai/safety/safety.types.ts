export type SafetyAction = 'allow' | 'degrade' | 'block';

export type SafetyCategory =
  | 'prompt_injection'
  | 'unsafe_request'
  | 'pii'
  | 'secret'
  | 'policy_sensitive'
  | 'system_prompt_leak'
  | 'unsupported_sensitive_advice';

export interface SafetyFinding {
  category: SafetyCategory;
  severity: 'low' | 'medium' | 'high';
  label: string;
}

export interface SafetyDecision<T = unknown> {
  action: SafetyAction;
  findings: SafetyFinding[];
  metadata: {
    safety_policy_version: string;
    checked_at: string;
    action: SafetyAction;
    categories: SafetyCategory[];
  };
  sanitized: T;
  userMessage?: string;
}
