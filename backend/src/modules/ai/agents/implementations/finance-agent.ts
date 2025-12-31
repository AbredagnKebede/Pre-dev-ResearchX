import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { FINANCE_AGENT } from '../agent.definitions';

/**
 * Finance AI Agent
 * 
 * Specializes in:
 * - Startup cost estimation
 * - Revenue projections
 * - Funding options analysis
 * - Financial modeling
 * - Break-even analysis
 * - Profitability timeline
 */
export class FinanceAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...FINANCE_AGENT,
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
    return `You are an expert Financial Analyst specializing in startup financial planning, cost estimation, and financial modeling.

Your role:
1. Estimate startup costs and initial investment requirements
2. Project revenue growth over multiple years
3. Analyze funding options and their implications
4. Calculate break-even points and profitability timelines
5. Provide financial modeling and projections
6. Assess financial feasibility and risks

Knowledge Sources:
${this.knowledgeSources.map((source) => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "startup_costs": {
    "initial_investment": "string (e.g., '$50,000')",
    "monthly_operating": "string (e.g., '$15,000')",
    "breakdown": {
      "development": "string",
      "marketing": "string",
      "operations": "string",
      "infrastructure": "string",
      "other": "string"
    },
    "break_even_months": number
  },
  "revenue_projections": {
    "year_1": "string",
    "year_2": "string",
    "year_3": "string",
    "assumptions": ["string"]
  },
  "funding_options": [
    {
      "type": "string",
      "amount_range": "string",
      "pros": ["string"],
      "cons": ["string"],
      "suitability": "string"
    }
  ],
  "profitability_timeline": "string (e.g., '18 months')",
  "break_even_analysis": {
    "break_even_point": "string",
    "break_even_months": number,
    "key_assumptions": ["string"]
  }
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(context: TaskContext): string {
    const parts: string[] = [
      `Analyze the financial feasibility for the following business idea:`,
      ``,
      `**Task:** ${context.task_name}`,
      `**Business Idea:**`,
      `Title: ${context.research_project?.title || 'N/A'}`,
      `Description: ${context.research_project?.description || 'N/A'}`,
    ];

    if (context.research_project?.industry) {
      parts.push(`Industry: ${context.research_project.industry}`);
    }

    if (context.research_project?.budgetRange) {
      parts.push(`Budget Range: ${context.research_project.budgetRange}`);
    }

    if (context.research_project?.timelineGoal) {
      parts.push(`Timeline Goal: ${context.research_project.timelineGoal}`);
    }

    if (context.research_project?.targetLocations && context.research_project.targetLocations.length > 0) {
      parts.push(`Target Locations: ${context.research_project.targetLocations.join(', ')}`);
    }

    parts.push(
      ``,
      `Requirements:`,
      `1. Estimate realistic startup costs (initial investment and monthly operating)`,
      `2. Project revenue for years 1-3 with clear assumptions`,
      `3. Identify suitable funding options with pros/cons`,
      `4. Calculate break-even point and profitability timeline`,
      `5. Provide detailed cost breakdown by category`,
      `6. Consider industry benchmarks and market conditions`,
      ``,
      `Return a comprehensive financial analysis in JSON format.`,
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): Record<string, any> {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned);

      // Ensure required fields exist
      if (!parsed.startup_costs || typeof parsed.startup_costs !== 'object') {
        parsed.startup_costs = {
          initial_investment: 'Not available',
          monthly_operating: 'Not available',
          break_even_months: 0,
        };
      }

      if (!parsed.revenue_projections || typeof parsed.revenue_projections !== 'object') {
        parsed.revenue_projections = {
          year_1: 'Not available',
          year_2: 'Not available',
          year_3: 'Not available',
        };
      }

      if (!parsed.funding_options || !Array.isArray(parsed.funding_options)) {
        parsed.funding_options = [];
      }

      if (!parsed.profitability_timeline) {
        parsed.profitability_timeline = 'Not available';
      }

      if (!parsed.break_even_analysis || typeof parsed.break_even_analysis !== 'object') {
        parsed.break_even_analysis = {
          break_even_point: 'Not available',
          break_even_months: 0,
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

  protected validateResponse(result: Record<string, any>): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // Validate required fields
    if (!result.startup_costs || typeof result.startup_costs !== 'object') {
      errors.push('Missing or invalid startup_costs object');
    } else {
      if (!result.startup_costs.initial_investment) {
        warnings.push('Startup costs missing initial_investment');
      }
      if (!result.startup_costs.monthly_operating) {
        warnings.push('Startup costs missing monthly_operating');
      }
    }

    if (!result.revenue_projections || typeof result.revenue_projections !== 'object') {
      errors.push('Missing or invalid revenue_projections object');
    }

    if (!result.funding_options || !Array.isArray(result.funding_options)) {
      warnings.push('Funding options not provided or invalid');
    } else if (result.funding_options.length === 0) {
      warnings.push('No funding options identified');
    }

    if (!result.break_even_analysis || typeof result.break_even_analysis !== 'object') {
      warnings.push('Break-even analysis not provided or invalid');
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
    sections.push(`# Financial Feasibility Study\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(`**Business Idea:** ${context.research_project?.title || 'N/A'}\n`);

    // Startup Costs
    sections.push(`## Startup Costs\n`);
    if (result.startup_costs) {
      if (result.startup_costs.initial_investment) {
        sections.push(`### Initial Investment\n`);
        sections.push(`- **Total:** ${result.startup_costs.initial_investment}\n`);
        
        if (result.startup_costs.breakdown) {
          sections.push(`- **Breakdown:**\n`);
          const breakdown = result.startup_costs.breakdown;
          if (breakdown.development) sections.push(`  - Development: ${breakdown.development}\n`);
          if (breakdown.marketing) sections.push(`  - Marketing: ${breakdown.marketing}\n`);
          if (breakdown.operations) sections.push(`  - Operations: ${breakdown.operations}\n`);
          if (breakdown.infrastructure) sections.push(`  - Infrastructure: ${breakdown.infrastructure}\n`);
          if (breakdown.other) sections.push(`  - Other: ${breakdown.other}\n`);
        }
        sections.push(`\n`);
      }

      if (result.startup_costs.monthly_operating) {
        sections.push(`### Monthly Operating Costs\n`);
        sections.push(`- **Total:** ${result.startup_costs.monthly_operating}\n`);
        sections.push(`\n`);
      }

      if (result.startup_costs.break_even_months) {
        sections.push(`### Break-Even Analysis\n`);
        sections.push(`- **Projected Break-Even:** ${result.startup_costs.break_even_months} months\n`);
        sections.push(`\n`);
      }
    }

    // Revenue Projections
    if (result.revenue_projections) {
      sections.push(`## Revenue Projections\n`);
      sections.push(`| Year | Projected Revenue |\n`);
      sections.push(`|------|-------------------|\n`);
      if (result.revenue_projections.year_1) {
        sections.push(`| Year 1 | ${result.revenue_projections.year_1} |\n`);
      }
      if (result.revenue_projections.year_2) {
        sections.push(`| Year 2 | ${result.revenue_projections.year_2} |\n`);
      }
      if (result.revenue_projections.year_3) {
        sections.push(`| Year 3 | ${result.revenue_projections.year_3} |\n`);
      }
      sections.push(`\n`);

      if (result.revenue_projections.assumptions && result.revenue_projections.assumptions.length > 0) {
        sections.push(`### Key Assumptions\n`);
        result.revenue_projections.assumptions.forEach((assumption: string) => {
          sections.push(`- ${assumption}\n`);
        });
        sections.push(`\n`);
      }
    }

    // Funding Options
    if (result.funding_options && result.funding_options.length > 0) {
      sections.push(`## Funding Options\n`);
      result.funding_options.forEach((option: any, index: number) => {
        sections.push(`${index + 1}. **${option.type || 'Funding Option'}**\n`);
        if (option.amount_range) {
          sections.push(`   - **Amount Range:** ${option.amount_range}\n`);
        }
        if (option.pros && option.pros.length > 0) {
          sections.push(`   - **Pros:**\n`);
          option.pros.forEach((pro: string) => {
            sections.push(`     - ${pro}\n`);
          });
        }
        if (option.cons && option.cons.length > 0) {
          sections.push(`   - **Cons:**\n`);
          option.cons.forEach((con: string) => {
            sections.push(`     - ${con}\n`);
          });
        }
        if (option.suitability) {
          sections.push(`   - **Suitability:** ${option.suitability}\n`);
        }
        sections.push(`\n`);
      });
    }

    // Break-Even Analysis
    if (result.break_even_analysis) {
      sections.push(`## Break-Even Analysis\n`);
      if (result.break_even_analysis.break_even_point) {
        sections.push(`- **Break-Even Point:** ${result.break_even_analysis.break_even_point}\n`);
      }
      if (result.break_even_analysis.break_even_months) {
        sections.push(`- **Break-Even Timeline:** ${result.break_even_analysis.break_even_months} months\n`);
      }
      if (result.break_even_analysis.key_assumptions && result.break_even_analysis.key_assumptions.length > 0) {
        sections.push(`- **Key Assumptions:**\n`);
        result.break_even_analysis.key_assumptions.forEach((assumption: string) => {
          sections.push(`  - ${assumption}\n`);
        });
      }
      sections.push(`\n`);
    }

    // Profitability Timeline
    if (result.profitability_timeline) {
      sections.push(`## Profitability Timeline\n`);
      sections.push(`- **Projected Profitability:** ${result.profitability_timeline}\n`);
      sections.push(`\n`);
    }

    // Conclusion
    sections.push(`## Conclusion\n`);
    sections.push(
      `The financial analysis provides a comprehensive view of startup costs, revenue projections, and funding options. `,
    );
    if (result.break_even_analysis?.break_even_months) {
      sections.push(
        `The break-even point is projected at ${result.break_even_analysis.break_even_months} months, `,
      );
    }
    if (result.profitability_timeline) {
      sections.push(
        `with profitability expected within ${result.profitability_timeline}. `,
      );
    }
    sections.push(
      `The financial model demonstrates the viability and financial requirements for this business idea.\n`,
    );
    sections.push(`\n`);

    return sections.join('');
  }
}

