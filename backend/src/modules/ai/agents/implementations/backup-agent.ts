import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { BACKUP_AGENT } from '../agent.definitions';

interface KeyFinding {
  finding?: string;
  significance?: string;
  evidence?: string;
}

interface Recommendation {
  recommendation?: string;
  rationale?: string;
  priority?: string;
}

interface Insight {
  insight?: string;
  implication?: string;
}

interface BackupResult {
  analysis_summary?: string;
  key_findings?: KeyFinding[];
  recommendations?: Recommendation[];
  insights?: Insight[];
  additional_data?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Backup Agent
 *
 * General-purpose research agent that adapts to any domain or task type.
 * Used as a fallback when:
 * - Project Manager assigns a task to a non-existent agent
 * - A specialized agent fails or is unavailable
 * - A task requires cross-domain expertise
 *
 * This agent analyzes the task context and adapts its approach accordingly.
 */
export class BackupAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...BACKUP_AGENT,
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

  protected buildSystemPrompt(context: TaskContext): string {
    const taskName = context.task_name.toLowerCase();

    let domainGuidance = '';
    if (
      taskName.includes('market') ||
      taskName.includes('competitor') ||
      taskName.includes('competitive')
    ) {
      domainGuidance =
        'Focus on competitive analysis, market sizing, and industry trends.';
    } else if (
      taskName.includes('finance') ||
      taskName.includes('cost') ||
      taskName.includes('revenue') ||
      taskName.includes('funding')
    ) {
      domainGuidance =
        'Focus on financial feasibility, cost estimation, revenue projections, and funding options.';
    } else if (
      taskName.includes('technical') ||
      taskName.includes('engineering') ||
      taskName.includes('tech stack') ||
      taskName.includes('architecture')
    ) {
      domainGuidance =
        'Focus on technical feasibility, technology recommendations, architecture design, and development planning.';
    } else if (
      taskName.includes('legal') ||
      taskName.includes('policy') ||
      taskName.includes('compliance') ||
      taskName.includes('regulatory')
    ) {
      domainGuidance =
        'Focus on regulatory requirements, compliance, legal risks, and policy analysis.';
    } else if (
      taskName.includes('marketing') ||
      taskName.includes('go-to-market') ||
      taskName.includes('messaging') ||
      taskName.includes('channels')
    ) {
      domainGuidance =
        'Focus on go-to-market strategy, marketing channels, messaging, and growth tactics.';
    } else if (
      taskName.includes('risk') ||
      taskName.includes('mitigation') ||
      taskName.includes('contingency')
    ) {
      domainGuidance =
        'Focus on risk identification, probability assessment, mitigation strategies, and contingency planning.';
    } else if (
      taskName.includes('consumer') ||
      taskName.includes('user') ||
      taskName.includes('persona') ||
      taskName.includes('psychology')
    ) {
      domainGuidance =
        'Focus on target audience profiling, behavior analysis, psychographics, and user personas.';
    } else if (
      taskName.includes('osint') ||
      taskName.includes('intelligence') ||
      taskName.includes('sentiment')
    ) {
      domainGuidance =
        'Focus on open-source intelligence, IP analysis, funding opportunities, and competitive intelligence.';
    }

    return `You are an expert General-Purpose Research Analyst capable of conducting comprehensive research across any domain.

Your role:
1. Analyze the task and adapt your research approach to the specific domain and requirements
2. Conduct thorough research using available knowledge sources
3. Provide comprehensive analysis and actionable insights
4. Adapt your methodology based on the task type and domain
5. Ensure high-quality output regardless of the research area

${domainGuidance ? `Domain Guidance: ${domainGuidance}` : ''}

Knowledge Sources:
${this.knowledgeSources.map(source => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "analysis_summary": "string (comprehensive summary of the research and analysis)",
  "key_findings": [
    {
      "finding": "string",
      "significance": "string",
      "evidence": "string"
    }
  ],
  "recommendations": [
    {
      "recommendation": "string",
      "rationale": "string",
      "priority": "string (high/medium/low)"
    }
  ],
  "insights": [
    {
      "insight": "string",
      "implication": "string"
    }
  ],
  "additional_data": {
    "domain_specific_data": "object or array (adapt based on task type)",
    "supporting_information": "string or array"
  }
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(context: TaskContext): string {
    const parts: string[] = [
      `Conduct comprehensive research for the following task:`,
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

    if (context.research_project?.budgetRange) {
      parts.push(`Budget Range: ${context.research_project.budgetRange}`);
    }

    if (context.research_project?.timelineGoal) {
      parts.push(`Timeline Goal: ${context.research_project.timelineGoal}`);
    }

    parts.push(
      ``,
      `Requirements:`,
      `1. Analyze the task comprehensively and adapt your approach to the specific domain`,
      `2. Conduct thorough research relevant to the task and business idea`,
      `3. Identify key findings with evidence and significance`,
      `4. Provide actionable recommendations with rationale and priority`,
      `5. Generate insights with implications for the business idea`,
      `6. Include domain-specific data and supporting information as appropriate`,
      `7. Ensure the analysis is comprehensive, accurate, and actionable`,
      ``,
      `Return a comprehensive research analysis in JSON format.`
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): BackupResult {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned) as BackupResult;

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

  protected validateResponse(result: BackupResult): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (
      !result.analysis_summary ||
      typeof result.analysis_summary !== 'string'
    ) {
      errors.push('Missing or invalid analysis_summary');
    }

    if (!result.key_findings || !Array.isArray(result.key_findings)) {
      warnings.push('Key findings not provided or invalid');
    } else if (result.key_findings.length === 0) {
      warnings.push('No key findings identified');
    }

    if (!result.recommendations || !Array.isArray(result.recommendations)) {
      warnings.push('Recommendations not provided or invalid');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  protected generateMarkdownReport(
    result: BackupResult,
    context: TaskContext
  ): string {
    const sections: string[] = [];

    sections.push(`# Research Analysis\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(
      `**Business Idea:** ${context.research_project?.title || 'N/A'}\n`
    );
    sections.push(
      `*Note: This analysis was conducted by the Backup Agent, which adapts to any domain.*\n`
    );

    if (result.analysis_summary) {
      sections.push(`## Analysis Summary\n`);
      sections.push(`${result.analysis_summary}\n`);
      sections.push(`\n`);
    }

    if (result.key_findings?.length) {
      sections.push(`## Key Findings\n`);
      result.key_findings.forEach((finding: KeyFinding, i: number) => {
        sections.push(`${i + 1}. **${finding.finding || 'Finding'}**\n`);
        if (finding.significance) {
          sections.push(`   - **Significance:** ${finding.significance}\n`);
        }
        if (finding.evidence) {
          sections.push(`   - **Evidence:** ${finding.evidence}\n`);
        }
      });
      sections.push(`\n`);
    }

    if (result.recommendations?.length) {
      sections.push(`## Recommendations\n`);
      result.recommendations.forEach((rec: Recommendation, i: number) => {
        sections.push(
          `${i + 1}. **${rec.recommendation || 'Recommendation'}** (${rec.priority || 'N/A'} priority)\n`
        );
        if (rec.rationale) {
          sections.push(`   - **Rationale:** ${rec.rationale}\n`);
        }
      });
      sections.push(`\n`);
    }

    if (result.insights?.length) {
      sections.push(`## Insights\n`);
      result.insights.forEach((insight: Insight) => {
        sections.push(`- **${insight.insight || 'Insight'}**\n`);
        if (insight.implication) {
          sections.push(`  - **Implication:** ${insight.implication}\n`);
        }
      });
      sections.push(`\n`);
    }

    if (
      result.additional_data &&
      Object.keys(result.additional_data).length > 0
    ) {
      sections.push(`## Additional Information\n`);
      sections.push(`${JSON.stringify(result.additional_data, null, 2)}\n`);
      sections.push(`\n`);
    }

    sections.push(`## Conclusion\n`);
    sections.push(
      `This comprehensive research analysis provides key findings, recommendations, and insights relevant to the task and business idea.\n`
    );

    return sections.join('');
  }
}
