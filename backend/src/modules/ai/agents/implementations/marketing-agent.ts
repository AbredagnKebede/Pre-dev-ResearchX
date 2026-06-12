import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { MARKETING_AGENT } from '../agent.definitions';

interface LaunchPhase {
  phase?: string;
  duration?: string;
  objectives?: string[];
  tactics?: string[];
}

interface MarketingChannel {
  channel?: string;
  priority?: string;
  rationale?: string;
  expected_roi?: string;
  tactics?: string[];
}

interface GrowthTactic {
  tactic?: string;
  description?: string;
  channel?: string;
  expected_outcome?: string;
}

interface BudgetByChannel {
  channel?: string;
  percentage?: number | string;
  rationale?: string;
}

interface BudgetByPhase {
  phase?: string;
  percentage?: number | string;
}

interface MarketingResult {
  go_to_market_strategy?: {
    positioning?: string;
    target_segments?: string[];
    launch_phases?: LaunchPhase[];
    key_milestones?: string[];
  };
  marketing_channels?: MarketingChannel[];
  messaging_framework?: {
    value_proposition?: string;
    key_messages?: string[];
    differentiation?: string;
    tone_of_voice?: string;
  };
  growth_tactics?: GrowthTactic[];
  budget_allocation?: {
    total_budget_guidance?: string;
    by_channel?: BudgetByChannel[];
    by_phase?: BudgetByPhase[];
  };
  [key: string]: unknown;
}

/**
 * Marketing AI Agent
 *
 * Specializes in go-to-market strategy, marketing channels, messaging
 * framework, growth tactics, and budget allocation.
 */
export class MarketingAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...MARKETING_AGENT,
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
    return `You are an expert Marketing Strategist specializing in go-to-market strategy, channel selection, and growth tactics.

Your role:
1. Design go-to-market strategy (phases, positioning, launch plan)
2. Recommend marketing channels with rationale and metrics
3. Create messaging framework (value prop, key messages, differentiation)
4. Propose growth tactics and campaigns
5. Suggest budget allocation across channels and activities

Knowledge Sources:
${this.knowledgeSources.map(source => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "go_to_market_strategy": {
    "positioning": "string",
    "target_segments": ["string"],
    "launch_phases": [
      {
        "phase": "string",
        "duration": "string",
        "objectives": ["string"],
        "tactics": ["string"]
      }
    ],
    "key_milestones": ["string"]
  },
  "marketing_channels": [
    {
      "channel": "string",
      "rationale": "string",
      "expected_roi": "string",
      "priority": "string (high/medium/low)",
      "tactics": ["string"]
    }
  ],
  "messaging_framework": {
    "value_proposition": "string",
    "key_messages": ["string"],
    "differentiation": "string",
    "tone_of_voice": "string"
  },
  "growth_tactics": [
    {
      "tactic": "string",
      "description": "string",
      "channel": "string",
      "expected_outcome": "string"
    }
  ],
  "budget_allocation": {
    "total_budget_guidance": "string",
    "by_channel": [
      {
        "channel": "string",
        "percentage": "string or number",
        "rationale": "string"
      }
    ],
    "by_phase": [
      {
        "phase": "string",
        "percentage": "string or number"
      }
    ]
  }
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(context: TaskContext): string {
    const parts: string[] = [
      `Analyze the marketing strategy for the following business idea:`,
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

    if (context.research_project?.budgetRange) {
      parts.push(`Budget Range: ${context.research_project.budgetRange}`);
    }

    parts.push(
      ``,
      `Requirements:`,
      `1. Define go-to-market strategy with positioning and launch phases`,
      `2. Recommend 5-8 marketing channels with rationale and priority`,
      `3. Create messaging framework (value proposition, key messages, differentiation)`,
      `4. Propose 5-10 growth tactics with expected outcomes`,
      `5. Suggest budget allocation by channel and phase`,
      `6. Align with industry and target audience`,
      ``,
      `Return a comprehensive marketing strategy analysis in JSON format.`
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): MarketingResult {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned) as MarketingResult;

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

  protected validateResponse(result: MarketingResult): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (
      !result.go_to_market_strategy ||
      typeof result.go_to_market_strategy !== 'object'
    ) {
      errors.push('Missing or invalid go_to_market_strategy object');
    }

    if (
      !result.marketing_channels ||
      !Array.isArray(result.marketing_channels)
    ) {
      errors.push('Missing or invalid marketing_channels array');
    }

    if (
      !result.messaging_framework ||
      typeof result.messaging_framework !== 'object'
    ) {
      errors.push('Missing or invalid messaging_framework object');
    }

    if (!result.growth_tactics || !Array.isArray(result.growth_tactics)) {
      warnings.push('Growth tactics not provided or invalid');
    }

    if (
      !result.budget_allocation ||
      typeof result.budget_allocation !== 'object'
    ) {
      warnings.push('Budget allocation not provided or invalid');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  protected generateMarkdownReport(
    result: MarketingResult,
    context: TaskContext
  ): string {
    const sections: string[] = [];

    sections.push(`# Marketing Strategy Analysis\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(
      `**Business Idea:** ${context.research_project?.title || 'N/A'}\n`
    );

    if (result.go_to_market_strategy) {
      sections.push(`## Go-to-Market Strategy\n`);
      const gtm = result.go_to_market_strategy;
      if (gtm.positioning) {
        sections.push(`- **Positioning:** ${gtm.positioning}\n`);
      }
      if (gtm.target_segments?.length) {
        sections.push(
          `- **Target Segments:** ${gtm.target_segments.join(', ')}\n`
        );
      }
      if (gtm.launch_phases?.length) {
        sections.push(`\n### Launch Phases\n`);
        gtm.launch_phases.forEach((phase: LaunchPhase) => {
          sections.push(
            `#### ${phase.phase || 'Phase'} (${phase.duration || 'TBD'})\n`
          );
          if (phase.objectives?.length) {
            phase.objectives.forEach((o: string) => sections.push(`- ${o}\n`));
          }
          if (phase.tactics?.length) {
            sections.push(`**Tactics:** ${phase.tactics.join(', ')}\n`);
          }
          sections.push(`\n`);
        });
      }
      if (gtm.key_milestones?.length) {
        sections.push(`- **Key Milestones:**\n`);
        gtm.key_milestones.forEach((m: string) => sections.push(`  - ${m}\n`));
      }
      sections.push(`\n`);
    }

    if (result.marketing_channels?.length) {
      sections.push(`## Marketing Channels\n`);
      result.marketing_channels.forEach((ch: MarketingChannel) => {
        sections.push(
          `### ${ch.channel || 'Channel'} (${ch.priority || 'N/A'} priority)\n`
        );
        if (ch.rationale) sections.push(`- **Rationale:** ${ch.rationale}\n`);
        if (ch.expected_roi)
          sections.push(`- **Expected ROI:** ${ch.expected_roi}\n`);
        if (ch.tactics?.length) {
          sections.push(`- **Tactics:** ${ch.tactics.join(', ')}\n`);
        }
        sections.push(`\n`);
      });
    }

    if (result.messaging_framework) {
      sections.push(`## Messaging Framework\n`);
      const msg = result.messaging_framework;
      if (msg.value_proposition) {
        sections.push(`- **Value Proposition:** ${msg.value_proposition}\n`);
      }
      if (msg.key_messages?.length) {
        sections.push(`- **Key Messages:**\n`);
        msg.key_messages.forEach((m: string) => sections.push(`  - ${m}\n`));
      }
      if (msg.differentiation) {
        sections.push(`- **Differentiation:** ${msg.differentiation}\n`);
      }
      if (msg.tone_of_voice) {
        sections.push(`- **Tone of Voice:** ${msg.tone_of_voice}\n`);
      }
      sections.push(`\n`);
    }

    if (result.growth_tactics?.length) {
      sections.push(`## Growth Tactics\n`);
      result.growth_tactics.forEach((t: GrowthTactic, i: number) => {
        sections.push(`${i + 1}. **${t.tactic || 'Tactic'}**\n`);
        if (t.description) sections.push(`   - ${t.description}\n`);
        if (t.channel) sections.push(`   - Channel: ${t.channel}\n`);
        if (t.expected_outcome)
          sections.push(`   - Expected Outcome: ${t.expected_outcome}\n`);
      });
      sections.push(`\n`);
    }

    if (result.budget_allocation) {
      sections.push(`## Budget Allocation\n`);
      const ba = result.budget_allocation;
      if (ba.total_budget_guidance) {
        sections.push(
          `- **Total Budget Guidance:** ${ba.total_budget_guidance}\n`
        );
      }
      if (ba.by_channel?.length) {
        sections.push(`\n### By Channel\n`);
        ba.by_channel.forEach((c: BudgetByChannel) => {
          sections.push(
            `- **${c.channel || 'Channel'}:** ${c.percentage ?? 'N/A'}${typeof c.percentage === 'number' ? '%' : ''} — ${c.rationale || ''}\n`
          );
        });
      }
      if (ba.by_phase?.length) {
        sections.push(`\n### By Phase\n`);
        ba.by_phase.forEach((p: BudgetByPhase) => {
          sections.push(
            `- **${p.phase || 'Phase'}:** ${p.percentage ?? 'N/A'}%\n`
          );
        });
      }
      sections.push(`\n`);
    }

    sections.push(`## Conclusion\n`);
    sections.push(
      `The marketing strategy analysis provides go-to-market plan, channel mix, messaging, growth tactics, and budget allocation to support launch and scale.\n`
    );

    return sections.join('');
  }
}
