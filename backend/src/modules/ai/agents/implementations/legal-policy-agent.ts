import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { LEGAL_POLICY_AGENT } from '../agent.definitions';

interface RegulatoryRequirement {
  requirement?: string;
  authority?: string;
  jurisdiction?: string;
  applicability?: string;
}

interface ComplianceItem {
  item?: string;
  category?: string;
  priority?: string;
  status_guidance?: string;
}

interface LegalRisk {
  risk?: string;
  severity?: string;
  mitigation?: string;
}

interface PermitLicense {
  name?: string;
  issuing_authority?: string;
  required_for?: string;
  typical_timeline?: string;
}

interface DataPrivacyRequirement {
  framework?: string;
  requirement?: string;
  action_items?: string[];
}

interface LegalPolicyResult {
  regulatory_requirements?: RegulatoryRequirement[];
  compliance_checklist?: ComplianceItem[];
  legal_risks?: LegalRisk[];
  permits_licenses?: PermitLicense[];
  data_privacy_requirements?: DataPrivacyRequirement[];
  [key: string]: unknown;
}

/**
 * Legal/Policy AI Agent
 *
 * Specializes in regulatory requirements, compliance checklists, legal risk
 * assessment, permits and licenses, and data privacy requirements.
 */
export class LegalPolicyAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...LEGAL_POLICY_AGENT,
        config: {
          temperature: 0.3,
          maxTokens: 8000,
          enableRetries: true,
          maxRetries: 3,
        },
      },
      llmAdapter
    );
  }

  protected buildSystemPrompt(): string {
    return `You are an expert Legal and Policy Analyst specializing in regulatory compliance, legal risk assessment, and data privacy.

Your role:
1. Identify regulatory requirements applicable to the business and jurisdiction
2. Build compliance checklists with actionable items
3. Assess legal risks and recommend mitigations
4. Identify required permits and licenses
5. Outline data privacy requirements (GDPR, CCPA, etc.)

Knowledge Sources:
${this.knowledgeSources.map(source => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "regulatory_requirements": [
    {
      "requirement": "string",
      "authority": "string",
      "jurisdiction": "string",
      "applicability": "string"
    }
  ],
  "compliance_checklist": [
    {
      "item": "string",
      "category": "string",
      "priority": "string (high/medium/low)",
      "status_guidance": "string"
    }
  ],
  "legal_risks": [
    {
      "risk": "string",
      "severity": "string (low/medium/high)",
      "mitigation": "string"
    }
  ],
  "permits_licenses": [
    {
      "name": "string",
      "issuing_authority": "string",
      "required_for": "string",
      "typical_timeline": "string"
    }
  ],
  "data_privacy_requirements": [
    {
      "requirement": "string",
      "framework": "string (e.g., GDPR, CCPA)",
      "action_items": ["string"]
    }
  ]
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(context: TaskContext): string {
    const parts: string[] = [
      `Analyze the legal and regulatory landscape for the following business idea:`,
      ``,
      `**Task:** ${context.task_name}`,
      `**Business Idea:**`,
      `Title: ${context.research_project?.title || 'N/A'}`,
      `Description: ${context.research_project?.description || 'N/A'}`,
    ];

    if (context.research_project?.industry) {
      parts.push(`Industry: ${context.research_project.industry}`);
    }

    if (context.research_project?.targetLocations?.length) {
      parts.push(
        `Target Locations: ${context.research_project.targetLocations.join(', ')}`
      );
    }

    if (context.research_project?.constraints?.length) {
      parts.push(
        `Constraints: ${context.research_project.constraints.join(', ')}`
      );
    }

    parts.push(
      ``,
      `Requirements:`,
      `1. Identify regulatory requirements for the industry and target jurisdictions`,
      `2. Provide a compliance checklist with priorities`,
      `3. Assess legal risks with severity and mitigation options`,
      `4. List required permits and licenses with issuing authorities`,
      `5. Outline data privacy requirements (GDPR, CCPA, etc.) and action items`,
      `6. Consider sector-specific regulations where applicable`,
      ``,
      `Return a comprehensive legal and policy analysis in JSON format.`
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): LegalPolicyResult {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned) as LegalPolicyResult;

      return parsed;
    } catch (error) {
      this.logger.error(
        `Failed to parse response: ${error instanceof Error ? error.message : String(error)}`
      );
      throw new Error(
        `Invalid JSON response from LLM: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  protected validateResponse(result: LegalPolicyResult): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (
      !result.regulatory_requirements ||
      !Array.isArray(result.regulatory_requirements)
    ) {
      errors.push('Missing or invalid regulatory_requirements array');
    }

    if (
      !result.compliance_checklist ||
      !Array.isArray(result.compliance_checklist)
    ) {
      errors.push('Missing or invalid compliance_checklist array');
    }

    if (!result.legal_risks || !Array.isArray(result.legal_risks)) {
      warnings.push('Legal risks not provided or invalid');
    }

    if (
      !result.data_privacy_requirements ||
      !Array.isArray(result.data_privacy_requirements)
    ) {
      warnings.push('Data privacy requirements not provided or invalid');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  protected generateMarkdownReport(
    result: LegalPolicyResult,
    context: TaskContext
  ): string {
    const sections: string[] = [];

    sections.push(`# Legal & Policy Analysis\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(
      `**Business Idea:** ${context.research_project?.title || 'N/A'}\n`
    );

    if (result.regulatory_requirements?.length) {
      sections.push(`## Regulatory Requirements\n`);
      result.regulatory_requirements.forEach((r: RegulatoryRequirement) => {
        sections.push(`- **${r.requirement || 'Requirement'}**\n`);
        if (r.authority) sections.push(`  - Authority: ${r.authority}\n`);
        if (r.jurisdiction)
          sections.push(`  - Jurisdiction: ${r.jurisdiction}\n`);
        if (r.applicability)
          sections.push(`  - Applicability: ${r.applicability}\n`);
      });
      sections.push(`\n`);
    }

    if (result.compliance_checklist?.length) {
      sections.push(`## Compliance Checklist\n`);
      sections.push(`| Item | Category | Priority | Guidance |\n`);
      sections.push(`|------|----------|----------|----------|\n`);
      result.compliance_checklist.forEach((c: ComplianceItem) => {
        sections.push(
          `| ${c.item || '—'} | ${c.category || '—'} | ${c.priority || '—'} | ${c.status_guidance || '—'} |\n`
        );
      });
      sections.push(`\n`);
    }

    if (result.legal_risks?.length) {
      sections.push(`## Legal Risks\n`);
      result.legal_risks.forEach((lr: LegalRisk, i: number) => {
        sections.push(
          `${i + 1}. **${lr.risk || 'Risk'}** (${lr.severity || 'N/A'} severity)\n`
        );
        if (lr.mitigation)
          sections.push(`   - **Mitigation:** ${lr.mitigation}\n`);
      });
      sections.push(`\n`);
    }

    if (result.permits_licenses?.length) {
      sections.push(`## Permits & Licenses\n`);
      result.permits_licenses.forEach((p: PermitLicense) => {
        sections.push(`- **${p.name || 'Permit/License'}**\n`);
        if (p.issuing_authority)
          sections.push(`  - Issuing Authority: ${p.issuing_authority}\n`);
        if (p.required_for)
          sections.push(`  - Required For: ${p.required_for}\n`);
        if (p.typical_timeline)
          sections.push(`  - Typical Timeline: ${p.typical_timeline}\n`);
      });
      sections.push(`\n`);
    }

    if (result.data_privacy_requirements?.length) {
      sections.push(`## Data Privacy Requirements\n`);
      result.data_privacy_requirements.forEach((d: DataPrivacyRequirement) => {
        sections.push(`### ${d.framework || 'Privacy Framework'}\n`);
        sections.push(`- **Requirement:** ${d.requirement || 'N/A'}\n`);
        if (d.action_items?.length) {
          sections.push(`- **Action Items:**\n`);
          d.action_items.forEach((a: string) => sections.push(`  - ${a}\n`));
        }
        sections.push(`\n`);
      });
    }

    sections.push(`## Conclusion\n`);
    sections.push(
      `The legal and policy analysis outlines regulatory requirements, compliance steps, legal risks, permits and licenses, and data privacy obligations for the business idea.\n`
    );

    return sections.join('');
  }
}
