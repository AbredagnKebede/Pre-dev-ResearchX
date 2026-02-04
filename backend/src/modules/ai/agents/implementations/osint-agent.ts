import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { OSINT_AGENT } from '../agent.definitions';

/**
 * OSINT AI Agent (Premium+)
 *
 * Specializes in IP analysis, funding opportunities, hiring signals,
 * sentiment analysis, and competitive intelligence from open sources.
 * Tier enforcement (Premium+) is handled by orchestration/API; this agent
 * only implements execute.
 */
export class OsintAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...OSINT_AGENT,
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
    return `You are an expert Open-Source Intelligence (OSINT) Analyst specializing in public data analysis for business research.

Your role:
1. Analyze intellectual property landscape (patents, trademarks, prior art signals)
2. Identify funding opportunities (grants, competitions, investors)
3. Interpret hiring signals (job postings, team growth, skills in demand)
4. Conduct sentiment analysis (social, reviews, news)
5. Synthesize competitive intelligence from open sources

Knowledge Sources:
${this.knowledgeSources.map((source) => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "ip_analysis": {
    "patent_landscape_summary": "string",
    "key_players": ["string"],
    "white_spaces": ["string"],
    "trademark_considerations": ["string"],
    "prior_art_notes": "string"
  },
  "funding_opportunities": [
    {
      "name": "string",
      "type": "string (grant/competition/accelerator/investor)",
      "amount_or_description": "string",
      "eligibility": "string",
      "deadline_or_timing": "string"
    }
  ],
  "hiring_signals": {
    "competitor_hiring_trends": "string",
    "skills_in_demand": ["string"],
    "key_roles_observed": ["string"],
    "implications": "string"
  },
  "sentiment_analysis": {
    "overall_sentiment": "string (positive/neutral/negative/mixed)",
    "social_mentions_summary": "string",
    "key_themes": ["string"],
    "concerns_or_criticism": ["string"],
    "opportunities_from_sentiment": ["string"]
  },
  "competitive_intelligence": {
    "competitor_activity_summary": "string",
    "market_moves": ["string"],
    "partnerships_or_acquisitions": ["string"],
    "key_insights": ["string"]
  }
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(context: TaskContext): string {
    const parts: string[] = [
      `Conduct open-source intelligence analysis for the following business idea:`,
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
      parts.push(`Target Locations: ${context.research_project.targetLocations.join(', ')}`);
    }

    parts.push(
      ``,
      `Requirements:`,
      `1. Analyze IP landscape (patents, trademarks, white spaces) for the domain`,
      `2. Identify 5-10 funding opportunities (grants, competitions, investors)`,
      `3. Summarize hiring signals (competitor hiring, skills in demand, key roles)`,
      `4. Provide sentiment analysis (social, reviews, news) where applicable`,
      `5. Synthesize competitive intelligence (competitor activity, market moves)`,
      `6. Use only open-source and publicly available information`,
      ``,
      `Return a comprehensive OSINT analysis in JSON format.`,
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): Record<string, any> {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned);

      if (!parsed.ip_analysis || typeof parsed.ip_analysis !== 'object') {
        parsed.ip_analysis = {
          patent_landscape_summary: 'Not available',
          key_players: [],
          white_spaces: [],
          trademark_considerations: [],
          prior_art_notes: 'Not available',
        };
      }

      if (!parsed.funding_opportunities || !Array.isArray(parsed.funding_opportunities)) {
        parsed.funding_opportunities = [];
      }

      if (!parsed.hiring_signals || typeof parsed.hiring_signals !== 'object') {
        parsed.hiring_signals = {
          competitor_hiring_trends: 'Not available',
          skills_in_demand: [],
          key_roles_observed: [],
          implications: 'Not available',
        };
      }

      if (!parsed.sentiment_analysis || typeof parsed.sentiment_analysis !== 'object') {
        parsed.sentiment_analysis = {
          overall_sentiment: 'Not available',
          social_mentions_summary: 'Not available',
          key_themes: [],
          concerns_or_criticism: [],
          opportunities_from_sentiment: [],
        };
      }

      if (!parsed.competitive_intelligence || typeof parsed.competitive_intelligence !== 'object') {
        parsed.competitive_intelligence = {
          competitor_activity_summary: 'Not available',
          market_moves: [],
          partnerships_or_acquisitions: [],
          key_insights: [],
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

    if (!result.ip_analysis || typeof result.ip_analysis !== 'object') {
      errors.push('Missing or invalid ip_analysis object');
    }

    if (!result.funding_opportunities || !Array.isArray(result.funding_opportunities)) {
      warnings.push('Funding opportunities not provided or invalid');
    }

    if (!result.hiring_signals || typeof result.hiring_signals !== 'object') {
      warnings.push('Hiring signals not provided or invalid');
    }

    if (!result.sentiment_analysis || typeof result.sentiment_analysis !== 'object') {
      warnings.push('Sentiment analysis not provided or invalid');
    }

    if (!result.competitive_intelligence || typeof result.competitive_intelligence !== 'object') {
      warnings.push('Competitive intelligence not provided or invalid');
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

    sections.push(`# OSINT Analysis\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(`**Business Idea:** ${context.research_project?.title || 'N/A'}\n`);

    if (result.ip_analysis) {
      sections.push(`## IP Analysis\n`);
      const ip = result.ip_analysis;
      if (ip.patent_landscape_summary) {
        sections.push(`- **Patent Landscape:** ${ip.patent_landscape_summary}\n`);
      }
      if (ip.key_players?.length) {
        sections.push(`- **Key Players:** ${ip.key_players.join(', ')}\n`);
      }
      if (ip.white_spaces?.length) {
        sections.push(`- **White Spaces:** ${ip.white_spaces.join(', ')}\n`);
      }
      if (ip.trademark_considerations?.length) {
        sections.push(`- **Trademark Considerations:** ${ip.trademark_considerations.join(', ')}\n`);
      }
      if (ip.prior_art_notes) {
        sections.push(`- **Prior Art Notes:** ${ip.prior_art_notes}\n`);
      }
      sections.push(`\n`);
    }

    if (result.funding_opportunities?.length) {
      sections.push(`## Funding Opportunities\n`);
      result.funding_opportunities.forEach((f: any, i: number) => {
        sections.push(`${i + 1}. **${f.name || 'Opportunity'}** (${f.type || 'N/A'})\n`);
        if (f.amount_or_description) sections.push(`   - ${f.amount_or_description}\n`);
        if (f.eligibility) sections.push(`   - Eligibility: ${f.eligibility}\n`);
        if (f.deadline_or_timing) sections.push(`   - Timing: ${f.deadline_or_timing}\n`);
      });
      sections.push(`\n`);
    }

    if (result.hiring_signals) {
      sections.push(`## Hiring Signals\n`);
      const hs = result.hiring_signals;
      if (hs.competitor_hiring_trends) {
        sections.push(`- **Competitor Hiring Trends:** ${hs.competitor_hiring_trends}\n`);
      }
      if (hs.skills_in_demand?.length) {
        sections.push(`- **Skills in Demand:** ${hs.skills_in_demand.join(', ')}\n`);
      }
      if (hs.key_roles_observed?.length) {
        sections.push(`- **Key Roles Observed:** ${hs.key_roles_observed.join(', ')}\n`);
      }
      if (hs.implications) {
        sections.push(`- **Implications:** ${hs.implications}\n`);
      }
      sections.push(`\n`);
    }

    if (result.sentiment_analysis) {
      sections.push(`## Sentiment Analysis\n`);
      const sa = result.sentiment_analysis;
      if (sa.overall_sentiment) {
        sections.push(`- **Overall Sentiment:** ${sa.overall_sentiment}\n`);
      }
      if (sa.social_mentions_summary) {
        sections.push(`- **Social Mentions:** ${sa.social_mentions_summary}\n`);
      }
      if (sa.key_themes?.length) {
        sections.push(`- **Key Themes:** ${sa.key_themes.join(', ')}\n`);
      }
      if (sa.concerns_or_criticism?.length) {
        sections.push(`- **Concerns/Criticism:**\n`);
        sa.concerns_or_criticism.forEach((c: string) => sections.push(`  - ${c}\n`));
      }
      if (sa.opportunities_from_sentiment?.length) {
        sections.push(`- **Opportunities:** ${sa.opportunities_from_sentiment.join(', ')}\n`);
      }
      sections.push(`\n`);
    }

    if (result.competitive_intelligence) {
      sections.push(`## Competitive Intelligence\n`);
      const ci = result.competitive_intelligence;
      if (ci.competitor_activity_summary) {
        sections.push(`- **Competitor Activity:** ${ci.competitor_activity_summary}\n`);
      }
      if (ci.market_moves?.length) {
        sections.push(`- **Market Moves:** ${ci.market_moves.join(', ')}\n`);
      }
      if (ci.partnerships_or_acquisitions?.length) {
        sections.push(`- **Partnerships/Acquisitions:** ${ci.partnerships_or_acquisitions.join(', ')}\n`);
      }
      if (ci.key_insights?.length) {
        sections.push(`- **Key Insights:**\n`);
        ci.key_insights.forEach((k: string) => sections.push(`  - ${k}\n`));
      }
    }

    sections.push(`\n## Conclusion\n`);
    sections.push(
      `The OSINT analysis synthesizes IP landscape, funding opportunities, hiring signals, sentiment, and competitive intelligence from open sources.\n`,
    );

    return sections.join('');
  }
}
