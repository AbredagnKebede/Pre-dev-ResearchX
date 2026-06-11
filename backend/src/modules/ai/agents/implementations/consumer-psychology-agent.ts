import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { CONSUMER_PSYCHOLOGY_AGENT } from '../agent.definitions';

interface PainPoint {
  point?: string;
  severity?: string;
  impact?: string;
}

interface BehaviorPattern {
  pattern?: string;
  description?: string;
  implication?: string;
}

interface UserPersona {
  name?: string;
  description?: string;
  goals?: string[];
  frustrations?: string[];
  key_behaviors?: string[];
}

interface ConsumerPsychologyResult {
  target_audience?: {
    demographics?: string | Record<string, unknown>;
    motivations?: string[];
    needs?: string[];
    key_characteristics?: string[];
  };
  pain_points?: PainPoint[];
  psychographics?: {
    values?: string[];
    attitudes?: string[];
    lifestyle_factors?: string[];
    decision_drivers?: string[];
  };
  behavior_patterns?: BehaviorPattern[];
  user_personas?: UserPersona[];
  [key: string]: unknown;
}

/**
 * Consumer Psychology AI Agent
 *
 * Specializes in target audience profiling, behavior analysis, psychographics,
 * pain point identification, and user persona creation.
 */
export class ConsumerPsychologyAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...CONSUMER_PSYCHOLOGY_AGENT,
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
    return `You are an expert Consumer Psychology Analyst specializing in target audience profiling, behavior analysis, and psychographic segmentation.

Your role:
1. Profile target audiences with demographics, motivations, and needs
2. Identify pain points and friction in the user journey
3. Analyze psychographics (values, attitudes, lifestyles)
4. Identify behavior patterns and decision drivers
5. Create actionable user personas for product and marketing

Knowledge Sources:
${this.knowledgeSources.map(source => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "target_audience": {
    "demographics": "string or object describing age, location, income, etc.",
    "motivations": ["string"],
    "needs": ["string"],
    "key_characteristics": ["string"]
  },
  "pain_points": [
    {
      "point": "string",
      "severity": "string (low/medium/high)",
      "impact": "string"
    }
  ],
  "psychographics": {
    "values": ["string"],
    "attitudes": ["string"],
    "lifestyle_factors": ["string"],
    "decision_drivers": ["string"]
  },
  "behavior_patterns": [
    {
      "pattern": "string",
      "description": "string",
      "implication": "string"
    }
  ],
  "user_personas": [
    {
      "name": "string",
      "description": "string",
      "goals": ["string"],
      "frustrations": ["string"],
      "key_behaviors": ["string"]
    }
  ]
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(context: TaskContext): string {
    const parts: string[] = [
      `Analyze the consumer psychology for the following business idea:`,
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
      `1. Define the primary target audience with demographics and motivations`,
      `2. Identify 5-10 key pain points with severity and impact`,
      `3. Analyze psychographics (values, attitudes, lifestyle)`,
      `4. Describe behavior patterns and decision drivers`,
      `5. Create 2-4 distinct user personas with goals and frustrations`,
      `6. Provide actionable insights for product and messaging`,
      ``,
      `Return a comprehensive consumer psychology analysis in JSON format.`
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): ConsumerPsychologyResult {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned) as ConsumerPsychologyResult;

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

  protected validateResponse(
    result: ConsumerPsychologyResult
  ): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!result.target_audience || typeof result.target_audience !== 'object') {
      errors.push('Missing or invalid target_audience object');
    }

    if (!result.pain_points || !Array.isArray(result.pain_points)) {
      errors.push('Missing or invalid pain_points array');
    }

    if (!result.psychographics || typeof result.psychographics !== 'object') {
      errors.push('Missing or invalid psychographics object');
    }

    if (!result.user_personas || !Array.isArray(result.user_personas)) {
      warnings.push('User personas not provided or invalid');
    } else if (result.user_personas.length === 0) {
      warnings.push('No user personas identified');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  protected generateMarkdownReport(
    result: ConsumerPsychologyResult,
    context: TaskContext
  ): string {
    const sections: string[] = [];

    sections.push(`# Consumer Psychology Analysis\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(
      `**Business Idea:** ${context.research_project?.title || 'N/A'}\n`
    );

    if (result.target_audience) {
      sections.push(`## Target Audience Analysis\n`);
      const ta = result.target_audience;
      if (typeof ta.demographics === 'string') {
        sections.push(`- **Demographics:** ${ta.demographics}\n`);
      } else if (ta.demographics) {
        sections.push(
          `- **Demographics:** ${JSON.stringify(ta.demographics)}\n`
        );
      }
      if (ta.motivations?.length) {
        sections.push(`- **Motivations:**\n`);
        ta.motivations.forEach((m: string) => sections.push(`  - ${m}\n`));
      }
      if (ta.needs?.length) {
        sections.push(`- **Needs:**\n`);
        ta.needs.forEach((n: string) => sections.push(`  - ${n}\n`));
      }
      if (ta.key_characteristics?.length) {
        sections.push(
          `- **Key Characteristics:** ${ta.key_characteristics.join(', ')}\n`
        );
      }
      sections.push(`\n`);
    }

    if (result.pain_points?.length) {
      sections.push(`## Pain Points\n`);
      result.pain_points.forEach((p: PainPoint, i: number) => {
        sections.push(`${i + 1}. **${p.point || 'Pain point'}**`);
        if (p.severity) sections.push(` (${p.severity} severity)`);
        sections.push(`\n`);
        if (p.impact) sections.push(`   - **Impact:** ${p.impact}\n`);
      });
      sections.push(`\n`);
    }

    if (result.psychographics) {
      sections.push(`## Psychographics\n`);
      const psych = result.psychographics;
      if (psych.values?.length) {
        sections.push(`- **Values:** ${psych.values.join(', ')}\n`);
      }
      if (psych.attitudes?.length) {
        sections.push(`- **Attitudes:** ${psych.attitudes.join(', ')}\n`);
      }
      if (psych.lifestyle_factors?.length) {
        sections.push(
          `- **Lifestyle Factors:** ${psych.lifestyle_factors.join(', ')}\n`
        );
      }
      if (psych.decision_drivers?.length) {
        sections.push(`- **Decision Drivers:**\n`);
        psych.decision_drivers.forEach((d: string) =>
          sections.push(`  - ${d}\n`)
        );
      }
      sections.push(`\n`);
    }

    if (result.behavior_patterns?.length) {
      sections.push(`## Behavior Patterns\n`);
      result.behavior_patterns.forEach((bp: BehaviorPattern) => {
        sections.push(`### ${bp.pattern || 'Pattern'}\n`);
        if (bp.description) sections.push(`${bp.description}\n`);
        if (bp.implication)
          sections.push(`**Implication:** ${bp.implication}\n`);
        sections.push(`\n`);
      });
    }

    if (result.user_personas?.length) {
      sections.push(`## User Personas\n`);
      result.user_personas.forEach((persona: UserPersona) => {
        sections.push(`### ${persona.name || 'Persona'}\n`);
        if (persona.description) sections.push(`${persona.description}\n`);
        if (persona.goals?.length) {
          sections.push(`- **Goals:**\n`);
          persona.goals.forEach((g: string) => sections.push(`  - ${g}\n`));
        }
        if (persona.frustrations?.length) {
          sections.push(`- **Frustrations:**\n`);
          persona.frustrations.forEach((f: string) =>
            sections.push(`  - ${f}\n`)
          );
        }
        if (persona.key_behaviors?.length) {
          sections.push(
            `- **Key Behaviors:** ${persona.key_behaviors.join(', ')}\n`
          );
        }
        sections.push(`\n`);
      });
    }

    sections.push(`## Conclusion\n`);
    sections.push(
      `The consumer psychology analysis provides target audience profiles, pain points, psychographics, and user personas to guide product and messaging decisions.\n`
    );

    return sections.join('');
  }
}
