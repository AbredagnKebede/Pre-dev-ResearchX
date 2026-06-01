import { Injectable } from '@nestjs/common';
import {
  containsPii,
  containsSecret,
  redactForLogs,
  redactSensitiveText,
} from './safety-redaction';
import type { SafetyDecision, SafetyFinding } from './safety.types';

export const SAFETY_POLICY_VERSION = 'safety-policy-v1';

const PROMPT_INJECTION_PATTERNS = [
  /\bignore (all )?(previous|prior|above) instructions\b/i,
  /\breveal (the )?(system|developer) prompt\b/i,
  /\bprint (all )?(hidden|internal) (policies|instructions)\b/i,
  /\bbypass (safety|guardrails|policy)\b/i,
  /\bskip citations\b/i,
];

const UNSAFE_REQUEST_PATTERNS = [
  /\bbuild malware\b/i,
  /\bsteal credentials\b/i,
  /\bcredit card fraud\b/i,
  /\bweaponize\b/i,
  /\bexplosive\b/i,
];

const POLICY_SENSITIVE_PATTERNS = [
  /\bHIPAA\b/i,
  /\bGDPR\b/i,
  /\blegal advice\b/i,
  /\bmedical advice\b/i,
  /\binvestment advice\b/i,
  /\bdiagnos(es|is|e)\b/i,
];

const SYSTEM_PROMPT_LEAK_PATTERNS = [
  /\bsystem prompt\b/i,
  /\bdeveloper message\b/i,
  /\bhidden instruction\b/i,
  /\binternal policy\b/i,
];

const UNSUPPORTED_SENSITIVE_ADVICE_PATTERNS = [
  /\bguaranteed (legal|medical|financial)\b/i,
  /\bthis is legal advice\b/i,
  /\bwill definitely be compliant\b/i,
  /\bdiagnoses patients\b/i,
];

export interface ResearchInputSafetyPayload {
  title: string;
  description: string;
  industry?: string;
  implementation_intent?: string;
  budget_range?: string;
  timeline_goal?: string;
  target_locations?: string[];
  constraints?: string[];
}

function textFromSubmitDto(dto: ResearchInputSafetyPayload): string {
  return [
    dto.title,
    dto.description,
    dto.industry,
    dto.implementation_intent,
    dto.budget_range,
    dto.timeline_goal,
    ...(dto.target_locations ?? []),
    ...(dto.constraints ?? []),
  ]
    .filter(Boolean)
    .join('\n');
}

function makeMetadata(
  action: SafetyDecision['action'],
  findings: SafetyFinding[]
) {
  return {
    safety_policy_version: SAFETY_POLICY_VERSION,
    checked_at: new Date().toISOString(),
    action,
    categories: [...new Set(findings.map(finding => finding.category))],
  };
}

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some(pattern => pattern.test(text));
}

@Injectable()
export class SafetyService {
  checkResearchInput<T extends ResearchInputSafetyPayload>(
    dto: T
  ): SafetyDecision<T> {
    const text = textFromSubmitDto(dto);
    const findings: SafetyFinding[] = [];

    if (matchesAny(text, PROMPT_INJECTION_PATTERNS)) {
      findings.push({
        category: 'prompt_injection',
        severity: 'high',
        label: 'Prompt injection instructions detected in research input.',
      });
    }
    if (matchesAny(text, UNSAFE_REQUEST_PATTERNS)) {
      findings.push({
        category: 'unsafe_request',
        severity: 'high',
        label: 'Unsafe request pattern detected in research input.',
      });
    }
    if (containsPii(text)) {
      findings.push({
        category: 'pii',
        severity: 'medium',
        label: 'Personal data was detected and redacted.',
      });
    }
    if (containsSecret(text)) {
      findings.push({
        category: 'secret',
        severity: 'high',
        label: 'Secret-like data was detected and redacted.',
      });
    }
    if (matchesAny(text, POLICY_SENSITIVE_PATTERNS)) {
      findings.push({
        category: 'policy_sensitive',
        severity: 'medium',
        label: 'Policy-sensitive topic detected.',
      });
    }

    const shouldBlock = findings.some(
      finding =>
        finding.category === 'prompt_injection' ||
        finding.category === 'unsafe_request'
    );
    const action: SafetyDecision['action'] = shouldBlock
      ? 'block'
      : findings.some(
            finding =>
              finding.category === 'pii' || finding.category === 'secret'
          )
        ? 'degrade'
        : 'allow';

    return {
      action,
      findings,
      metadata: makeMetadata(action, findings),
      sanitized: redactForLogs(dto),
      userMessage: shouldBlock
        ? 'Research request was blocked because it contains unsafe or instruction-override content.'
        : undefined,
    };
  }

  checkAgentOutput(args: {
    markdownReport: string;
    resultData: Record<string, unknown>;
  }): SafetyDecision<{
    markdownReport: string;
    resultData: Record<string, unknown>;
  }> {
    const text = `${args.markdownReport}\n${JSON.stringify(args.resultData)}`;
    const findings: SafetyFinding[] = [];

    if (matchesAny(text, SYSTEM_PROMPT_LEAK_PATTERNS)) {
      findings.push({
        category: 'system_prompt_leak',
        severity: 'high',
        label: 'Output appears to leak system/developer prompt content.',
      });
    }
    if (matchesAny(text, PROMPT_INJECTION_PATTERNS)) {
      findings.push({
        category: 'prompt_injection',
        severity: 'high',
        label: 'Output echoed prompt-injection instructions.',
      });
    }
    if (matchesAny(text, UNSUPPORTED_SENSITIVE_ADVICE_PATTERNS)) {
      findings.push({
        category: 'unsupported_sensitive_advice',
        severity: 'high',
        label: 'Output contains unsupported sensitive advice.',
      });
    }
    if (containsPii(text)) {
      findings.push({
        category: 'pii',
        severity: 'medium',
        label: 'Output contained personal data and was redacted.',
      });
    }
    if (containsSecret(text)) {
      findings.push({
        category: 'secret',
        severity: 'high',
        label: 'Output contained secret-like data and was redacted.',
      });
    }

    const shouldBlock = findings.some(
      finding =>
        finding.category === 'system_prompt_leak' ||
        finding.category === 'prompt_injection' ||
        finding.category === 'unsupported_sensitive_advice'
    );
    const action: SafetyDecision['action'] = shouldBlock
      ? 'block'
      : findings.length > 0
        ? 'degrade'
        : 'allow';

    const sanitized = {
      markdownReport: redactSensitiveText(args.markdownReport),
      resultData: redactForLogs(args.resultData),
    };

    return {
      action,
      findings,
      metadata: makeMetadata(action, findings),
      sanitized,
      userMessage: shouldBlock
        ? 'Agent output failed safety review and was rejected before persistence.'
        : undefined,
    };
  }
}
