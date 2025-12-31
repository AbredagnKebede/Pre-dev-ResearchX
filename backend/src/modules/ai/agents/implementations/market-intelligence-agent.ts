import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { MARKET_INTELLIGENCE_AGENT } from '../agent.definitions';

/**
 * Market Intelligence AI Agent
 * 
 * Specializes in:
 * - Competitive analysis
 * - Market sizing
 * - SWOT analysis
 * - Industry trends
 * - Market gaps identification
 * - Competitor profiling
 */
export class MarketIntelligenceAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...MARKET_INTELLIGENCE_AGENT,
        config: {
          temperature: 0.3,
          maxTokens: 8000,
          enableRetries: true,
          maxRetries: 3,
        },
      },
      llmAdapter,
    );
  }

  protected buildSystemPrompt(_context: TaskContext): string {
    return `You are an expert Market Intelligence Analyst specializing in competitive analysis, market sizing, and industry trend analysis.

Your role:
1. Analyze competitive landscapes and identify key competitors
2. Estimate market size and growth rates
3. Identify market gaps and opportunities
4. Conduct SWOT analysis for competitive positioning
5. Analyze industry trends and their implications
6. Profile competitors with strengths, weaknesses, and market share

Knowledge Sources:
${this.knowledgeSources.map((source) => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "competitors": [
    {
      "name": "string",
      "market_share": "string",
      "strengths": ["string"],
      "weaknesses": ["string"],
      "key_differentiators": ["string"]
    }
  ],
  "market_size": "string (e.g., '$2.5B')",
  "growth_rate": "string (e.g., '15% YoY')",
  "market_gaps": ["string"],
  "trends": [
    {
      "trend_name": "string",
      "description": "string",
      "impact": "string"
    }
  ],
  "swot_analysis": {
    "strengths": ["string"],
    "weaknesses": ["string"],
    "opportunities": ["string"],
    "threats": ["string"]
  }
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(
    context: TaskContext,
  ): string {
    const parts: string[] = [
      `Analyze the market intelligence for the following business idea:`,
      ``,
      `**Task:** ${context.task_name}`,
      `**Business Idea:**`,
      `Title: ${context.research_project?.title || 'N/A'}`,
      `Description: ${context.research_project?.description || 'N/A'}`,
    ];

    if (context.research_project?.industry) {
      parts.push(`Industry: ${context.research_project.industry}`);
    }

    if (context.research_project?.targetLocations && context.research_project.targetLocations.length > 0) {
      parts.push(`Target Locations: ${context.research_project.targetLocations.join(', ')}`);
    }

    if (context.research_project?.constraints && context.research_project.constraints.length > 0) {
      parts.push(`Constraints: ${context.research_project.constraints.join(', ')}`);
    }

    parts.push(
      ``,
      `Requirements:`,
      `1. Identify at least 3-5 major competitors in this market`,
      `2. Estimate market size and growth rate`,
      `3. Identify market gaps and opportunities`,
      `4. Analyze current industry trends`,
      `5. Conduct SWOT analysis`,
      `6. Provide actionable insights for competitive positioning`,
      ``,
      `Return a comprehensive market intelligence analysis in JSON format.`,
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): Record<string, any> {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned);

      // Ensure required fields exist
      if (!parsed.competitors || !Array.isArray(parsed.competitors)) {
        parsed.competitors = [];
      }
      if (!parsed.market_size) {
        parsed.market_size = 'Not available';
      }
      if (!parsed.growth_rate) {
        parsed.growth_rate = 'Not available';
      }
      if (!parsed.market_gaps || !Array.isArray(parsed.market_gaps)) {
        parsed.market_gaps = [];
      }
      if (!parsed.trends || !Array.isArray(parsed.trends)) {
        parsed.trends = [];
      }
      if (!parsed.swot_analysis || typeof parsed.swot_analysis !== 'object') {
        parsed.swot_analysis = {
          strengths: [],
          weaknesses: [],
          opportunities: [],
          threats: [],
        };
      }

      return parsed;
    } catch (error) {
      this.logger.error(
        `Failed to parse response: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new Error(
        `Invalid JSON response from LLM: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  protected validateResponse(
    result: Record<string, any>,
  ): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // Validate required fields
    if (!result.competitors || !Array.isArray(result.competitors)) {
      errors.push('Missing or invalid competitors array');
    } else if (result.competitors.length === 0) {
      warnings.push('No competitors identified');
    }

    if (!result.market_size || typeof result.market_size !== 'string') {
      warnings.push('Market size not provided or invalid');
    }

    if (!result.swot_analysis || typeof result.swot_analysis !== 'object') {
      errors.push('Missing or invalid SWOT analysis');
    } else {
      const requiredSwotFields = ['strengths', 'weaknesses', 'opportunities', 'threats'];
      for (const field of requiredSwotFields) {
        if (!Array.isArray(result.swot_analysis[field])) {
          errors.push(`SWOT analysis missing ${field} array`);
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  protected generateMarkdownReport(
    result: Record<string, any>,
    context: TaskContext,
  ): string {
    const sections: string[] = [];

    // Title
    sections.push(`# Market Intelligence Analysis\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(`**Business Idea:** ${context.research_project?.title || 'N/A'}\n`);

    // Executive Summary
    sections.push(`## Executive Summary\n`);
    if (result.market_size && result.growth_rate) {
      sections.push(
        `The market analysis reveals a ${result.market_size} market growing at ${result.growth_rate}. `,
      );
    }
    if (result.competitors && result.competitors.length > 0) {
      sections.push(
        `${result.competitors.length} major competitor${result.competitors.length > 1 ? 's' : ''} have been identified in this space.`,
      );
    }
    if (result.market_gaps && result.market_gaps.length > 0) {
      sections.push(
        `${result.market_gaps.length} key market gap${result.market_gaps.length > 1 ? 's' : ''} present opportunities for new entrants.\n`,
      );
    }

    // Competitive Landscape
    if (result.competitors && result.competitors.length > 0) {
      sections.push(`## Competitive Landscape\n`);
      for (const competitor of result.competitors) {
        sections.push(`### ${competitor.name || 'Unknown Competitor'}\n`);
        if (competitor.market_share) {
          sections.push(`- **Market Share:** ${competitor.market_share}\n`);
        }
        if (competitor.strengths && competitor.strengths.length > 0) {
          sections.push(`- **Strengths:**\n`);
          competitor.strengths.forEach((strength: string) => {
            sections.push(`  - ${strength}\n`);
          });
        }
        if (competitor.weaknesses && competitor.weaknesses.length > 0) {
          sections.push(`- **Weaknesses:**\n`);
          competitor.weaknesses.forEach((weakness: string) => {
            sections.push(`  - ${weakness}\n`);
          });
        }
        if (competitor.key_differentiators && competitor.key_differentiators.length > 0) {
          sections.push(`- **Key Differentiators:**\n`);
          competitor.key_differentiators.forEach((diff: string) => {
            sections.push(`  - ${diff}\n`);
          });
        }
        sections.push(`\n`);
      }
    }

    // Market Size & Growth
    sections.push(`## Market Size & Growth\n`);
    if (result.market_size) {
      sections.push(`- **Market Size:** ${result.market_size}\n`);
    }
    if (result.growth_rate) {
      sections.push(`- **Growth Rate:** ${result.growth_rate}\n`);
    }
    sections.push(`\n`);

    // Market Opportunities
    if (result.market_gaps && result.market_gaps.length > 0) {
      sections.push(`## Market Opportunities\n`);
      sections.push(`Identified market gaps include:\n`);
      result.market_gaps.forEach((gap: string, index: number) => {
        sections.push(`${index + 1}. ${gap}\n`);
      });
      sections.push(`\n`);
    }

    // Industry Trends
    if (result.trends && result.trends.length > 0) {
      sections.push(`## Industry Trends\n`);
      for (const trend of result.trends) {
        sections.push(`### ${trend.trend_name || 'Trend'}\n`);
        if (trend.description) {
          sections.push(`${trend.description}\n`);
        }
        if (trend.impact) {
          sections.push(`**Impact:** ${trend.impact}\n`);
        }
        sections.push(`\n`);
      }
    }

    // SWOT Analysis
    if (result.swot_analysis) {
      sections.push(`## SWOT Analysis\n`);
      const swot = result.swot_analysis;

      if (swot.strengths && swot.strengths.length > 0) {
        sections.push(`### Strengths\n`);
        swot.strengths.forEach((strength: string) => {
          sections.push(`- ${strength}\n`);
        });
        sections.push(`\n`);
      }

      if (swot.weaknesses && swot.weaknesses.length > 0) {
        sections.push(`### Weaknesses\n`);
        swot.weaknesses.forEach((weakness: string) => {
          sections.push(`- ${weakness}\n`);
        });
        sections.push(`\n`);
      }

      if (swot.opportunities && swot.opportunities.length > 0) {
        sections.push(`### Opportunities\n`);
        swot.opportunities.forEach((opportunity: string) => {
          sections.push(`- ${opportunity}\n`);
        });
        sections.push(`\n`);
      }

      if (swot.threats && swot.threats.length > 0) {
        sections.push(`### Threats\n`);
        swot.threats.forEach((threat: string) => {
          sections.push(`- ${threat}\n`);
        });
        sections.push(`\n`);
      }
    }

    // Conclusion
    sections.push(`## Conclusion\n`);
    sections.push(
      `The market analysis provides comprehensive insights into the competitive landscape, market opportunities, and industry trends. `,
    );
    if (result.market_gaps && result.market_gaps.length > 0) {
      sections.push(
        `Key opportunities exist in identified market gaps that can be leveraged for competitive advantage.`,
      );
    }
    sections.push(`\n`);

    return sections.join('');
  }
}

