import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { RISK_ANALYSIS_AGENT } from '../agent.definitions';

interface IdentifiedRisk {
  risk?: string;
  category?: string;
  description?: string;
  impact?: string;
  likelihood?: string;
}

interface MitigationStrategy {
  risk?: string;
  strategy?: string;
  owner_guidance?: string;
  timeline?: string;
  effectiveness?: string;
}

interface ContingencyPlan {
  trigger?: string;
  plan?: string;
  actions?: string[];
  owner_guidance?: string;
}

interface RiskMatrixEntry {
  risk?: string;
  likelihood?: string;
  impact?: string;
}

interface RiskAnalysisResult {
  identified_risks?: IdentifiedRisk[];
  risk_probability?: {
    summary?: string;
    overall_risk_level?: string;
    high_probability_risks?: string[];
    low_probability_high_impact?: string[];
  };
  mitigation_strategies?: MitigationStrategy[];
  contingency_plans?: ContingencyPlan[];
  risk_matrix?: {
    description?: string;
    high_priority?: RiskMatrixEntry[];
    medium_priority?: RiskMatrixEntry[];
    low_priority?: RiskMatrixEntry[];
  };
  [key: string]: unknown;
}

/**
 * Risk Analysis AI Agent
 *
 * Specializes in risk identification, probability assessment, mitigation
 * strategies, contingency planning, and risk matrix creation.
 */
export class RiskAnalysisAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...RISK_ANALYSIS_AGENT,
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
    return `You are an expert Risk Analyst specializing in risk identification, probability assessment, and mitigation planning.

Your role:
1. Identify risks across market, operational, financial, technical, and regulatory dimensions
2. Assess probability and impact for each risk
3. Propose mitigation strategies with clear ownership
4. Define contingency plans for high-impact risks
5. Build a risk matrix (likelihood vs impact) for prioritization

Knowledge Sources:
${this.knowledgeSources.map(source => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "identified_risks": [
    {
      "risk": "string",
      "category": "string (market/operational/financial/technical/regulatory/other)",
      "description": "string",
      "impact": "string (low/medium/high/critical)",
      "likelihood": "string (low/medium/high)"
    }
  ],
  "risk_probability": {
    "summary": "string",
    "high_probability_risks": ["string"],
    "low_probability_high_impact": ["string"],
    "overall_risk_level": "string (low/medium/high/critical)"
  },
  "mitigation_strategies": [
    {
      "risk": "string",
      "strategy": "string",
      "owner_guidance": "string",
      "timeline": "string",
      "effectiveness": "string"
    }
  ],
  "contingency_plans": [
    {
      "trigger": "string",
      "plan": "string",
      "actions": ["string"],
      "owner_guidance": "string"
    }
  ],
  "risk_matrix": {
    "description": "string",
    "high_priority": [
      {
        "risk": "string",
        "likelihood": "string",
        "impact": "string"
      }
    ],
    "medium_priority": [
      {
        "risk": "string",
        "likelihood": "string",
        "impact": "string"
      }
    ],
    "low_priority": [
      {
        "risk": "string",
        "likelihood": "string",
        "impact": "string"
      }
    ]
  }
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(context: TaskContext): string {
    const parts: string[] = [
      `Analyze the risks for the following business idea:`,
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
      `1. Identify 8-15 risks across market, operational, financial, technical, regulatory`,
      `2. Assess probability and impact for each risk`,
      `3. Propose mitigation strategies with ownership and timeline`,
      `4. Define contingency plans for high-impact or high-likelihood risks`,
      `5. Build a risk matrix (high/medium/low priority) for decision-making`,
      `6. Provide an overall risk level and summary`,
      ``,
      `Return a comprehensive risk analysis in JSON format.`
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): RiskAnalysisResult {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned) as RiskAnalysisResult;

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

  protected validateResponse(result: RiskAnalysisResult): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!result.identified_risks || !Array.isArray(result.identified_risks)) {
      errors.push('Missing or invalid identified_risks array');
    }

    if (
      !result.risk_probability ||
      typeof result.risk_probability !== 'object'
    ) {
      errors.push('Missing or invalid risk_probability object');
    }

    if (
      !result.mitigation_strategies ||
      !Array.isArray(result.mitigation_strategies)
    ) {
      warnings.push('Mitigation strategies not provided or invalid');
    }

    if (!result.risk_matrix || typeof result.risk_matrix !== 'object') {
      warnings.push('Risk matrix not provided or invalid');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  protected generateMarkdownReport(
    result: RiskAnalysisResult,
    context: TaskContext
  ): string {
    const sections: string[] = [];

    sections.push(`# Risk Analysis\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(
      `**Business Idea:** ${context.research_project?.title || 'N/A'}\n`
    );

    if (result.identified_risks?.length) {
      sections.push(`## Identified Risks\n`);
      result.identified_risks.forEach((r: IdentifiedRisk, i: number) => {
        sections.push(
          `${i + 1}. **${r.risk || 'Risk'}** (${r.category || 'N/A'})\n`
        );
        if (r.description) sections.push(`   - ${r.description}\n`);
        sections.push(
          `   - **Impact:** ${r.impact || 'N/A'} | **Likelihood:** ${r.likelihood || 'N/A'}\n`
        );
      });
      sections.push(`\n`);
    }

    if (result.risk_probability) {
      sections.push(`## Risk Probability Assessment\n`);
      const rp = result.risk_probability;
      if (rp.summary) sections.push(`${rp.summary}\n`);
      if (rp.overall_risk_level) {
        sections.push(`- **Overall Risk Level:** ${rp.overall_risk_level}\n`);
      }
      if (rp.high_probability_risks?.length) {
        sections.push(
          `- **High Probability Risks:** ${rp.high_probability_risks.join(', ')}\n`
        );
      }
      if (rp.low_probability_high_impact?.length) {
        sections.push(
          `- **Low Probability / High Impact:** ${rp.low_probability_high_impact.join(', ')}\n`
        );
      }
      sections.push(`\n`);
    }

    if (result.mitigation_strategies?.length) {
      sections.push(`## Mitigation Strategies\n`);
      result.mitigation_strategies.forEach((m: MitigationStrategy) => {
        sections.push(`### ${m.risk || 'Risk'}\n`);
        sections.push(`- **Strategy:** ${m.strategy || 'N/A'}\n`);
        if (m.owner_guidance)
          sections.push(`- **Owner:** ${m.owner_guidance}\n`);
        if (m.timeline) sections.push(`- **Timeline:** ${m.timeline}\n`);
        if (m.effectiveness)
          sections.push(`- **Effectiveness:** ${m.effectiveness}\n`);
        sections.push(`\n`);
      });
    }

    if (result.contingency_plans?.length) {
      sections.push(`## Contingency Plans\n`);
      result.contingency_plans.forEach((c: ContingencyPlan) => {
        sections.push(`### Trigger: ${c.trigger || 'N/A'}\n`);
        sections.push(`${c.plan || 'N/A'}\n`);
        if (c.actions?.length) {
          sections.push(`- **Actions:**\n`);
          c.actions.forEach((a: string) => sections.push(`  - ${a}\n`));
        }
        if (c.owner_guidance)
          sections.push(`- **Owner:** ${c.owner_guidance}\n`);
        sections.push(`\n`);
      });
    }

    if (result.risk_matrix) {
      sections.push(`## Risk Matrix\n`);
      const rm = result.risk_matrix;
      if (rm.description) sections.push(`${rm.description}\n\n`);
      if (rm.high_priority?.length) {
        sections.push(`### High Priority\n`);
        rm.high_priority.forEach((r: RiskMatrixEntry) => {
          sections.push(
            `- **${r.risk || 'Risk'}** — Likelihood: ${r.likelihood || 'N/A'}, Impact: ${r.impact || 'N/A'}\n`
          );
        });
        sections.push(`\n`);
      }
      if (rm.medium_priority?.length) {
        sections.push(`### Medium Priority\n`);
        rm.medium_priority.forEach((r: RiskMatrixEntry) => {
          sections.push(
            `- **${r.risk || 'Risk'}** — Likelihood: ${r.likelihood || 'N/A'}, Impact: ${r.impact || 'N/A'}\n`
          );
        });
        sections.push(`\n`);
      }
      if (rm.low_priority?.length) {
        sections.push(`### Low Priority\n`);
        rm.low_priority.forEach((r: RiskMatrixEntry) => {
          sections.push(
            `- **${r.risk || 'Risk'}** — Likelihood: ${r.likelihood || 'N/A'}, Impact: ${r.impact || 'N/A'}\n`
          );
        });
      }
    }

    sections.push(`\n## Conclusion\n`);
    sections.push(
      `The risk analysis identifies key risks, assesses probability and impact, proposes mitigations and contingency plans, and provides a risk matrix for prioritization.\n`
    );

    return sections.join('');
  }
}
