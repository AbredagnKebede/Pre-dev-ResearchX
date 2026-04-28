import { Injectable, Logger } from '@nestjs/common';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { ChatMessage } from '../../llm/types/llm.types';
import { TokenEstimator } from '../../llm/utils/token-estimator.util';
import { parseJsonResponse } from '../utils/json-parser.util';
import { INTEGRATION_AI_CONFIG } from '../config/integration-ai.config';
import {
  ResearchProjectData,
  TaskData,
  HolisticAnalysisResult,
  BenchmarkScoresResponse,
} from '../types/integration-ai.types';
import {
  HOLISTIC_ANALYSIS_SYSTEM_PROMPT,
  EXECUTIVE_SUMMARY_SYSTEM_PROMPT,
  NEXT_STEPS_SYSTEM_PROMPT,
  buildHolisticAnalysisUserPrompt,
  buildExecutiveSummaryUserPrompt,
  buildNextStepsUserPrompt,
} from '../prompts/integration-ai-prompts';
import { HolisticAnalysisSchema } from '../../validation/schemas/agent-output.schemas';

/**
 * Service responsible for orchestrating LLM calls for synthesis
 * Separates LLM orchestration from business logic
 */
@Injectable()
export class SynthesisOrchestrator {
  private readonly logger = new Logger(SynthesisOrchestrator.name);

  // Gemini Flash 1M context is generous, but Groq/OpenRouter may have 8-32K limits.
  // Use a conservative default that works across all fallback providers.
  private readonly MAX_INPUT_TOKENS = parseInt(
    process.env.SYNTHESIS_MAX_INPUT_TOKENS || '120000',
    10,
  );

  constructor(private readonly llmAdapter: LLMAdapterService) {}

  /**
   * Truncate task markdown reports proportionally if total tokens exceed the
   * context window budget. Keeps the first 60% and last 20% of each task
   * output to preserve introductions and conclusions.
   */
  private fitTasksToContextWindow(tasksData: TaskData[]): {
    tasks: TaskData[];
    truncated: boolean;
  } {
    const taskTokens = tasksData.map((task) => ({
      task,
      tokens: TokenEstimator.estimateTokensFromString(task.markdownReport || ''),
    }));

    const totalTokens = taskTokens.reduce((sum, t) => sum + t.tokens, 0);

    if (totalTokens <= this.MAX_INPUT_TOKENS) {
      return { tasks: tasksData, truncated: false };
    }

    const ratio = this.MAX_INPUT_TOKENS / totalTokens;
    this.logger.warn(
      `Synthesis input exceeds budget: ${totalTokens} tokens > ${this.MAX_INPUT_TOKENS} limit. Truncating to ${Math.round(ratio * 100)}% per task.`,
    );

    const truncatedTasks = taskTokens.map(({ task, tokens }) => {
      // ~4 chars per token for reverse estimation
      const targetChars = Math.floor(tokens * ratio * 4);
      const report = task.markdownReport || '';

      if (report.length <= targetChars) return task;

      const keepStart = Math.floor(targetChars * 0.6);
      const keepEnd = Math.floor(targetChars * 0.2);

      return {
        ...task,
        markdownReport: [
          report.substring(0, keepStart),
          '\n\n[... section truncated for synthesis ...]\n\n',
          report.substring(report.length - keepEnd),
        ].join(''),
      };
    });

    return { tasks: truncatedTasks, truncated: true };
  }

  /**
   * Perform holistic analysis of the entire document
   */
  async performHolisticAnalysis(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): Promise<HolisticAnalysisResult> {
    this.logger.log('Performing holistic analysis');

    const { tasks: fittedTasks, truncated } = this.fitTasksToContextWindow(tasksData);
    if (truncated) {
      this.logger.warn('Task outputs were truncated to fit context window for holistic analysis');
    }

    const systemPrompt = HOLISTIC_ANALYSIS_SYSTEM_PROMPT;
    const userPrompt = buildHolisticAnalysisUserPrompt(projectData, fittedTasks);

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    try {
      const response = await this.llmAdapter.chat({
        messages,
        temperature: INTEGRATION_AI_CONFIG.DEFAULT_TEMPERATURE,
        max_tokens: INTEGRATION_AI_CONFIG.DEFAULT_MAX_TOKENS,
        response_format: { type: 'json_object' },
      });

      return this.parseHolisticAnalysisResponse(response.content);
    } catch (error) {
      this.logger.warn(
        `Holistic analysis failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Return empty analysis on failure
      return {
        gaps: [],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      };
    }
  }

  /**
   * Generate executive summary
   */
  async generateExecutiveSummary(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): Promise<string> {
    this.logger.log('Generating executive summary');

    const { tasks: fittedTasks } = this.fitTasksToContextWindow(tasksData);

    const systemPrompt = EXECUTIVE_SUMMARY_SYSTEM_PROMPT;
    const userPrompt = buildExecutiveSummaryUserPrompt(projectData, fittedTasks);

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    try {
      const response = await this.llmAdapter.chat({
        messages,
        temperature: INTEGRATION_AI_CONFIG.DEFAULT_TEMPERATURE,
        max_tokens: INTEGRATION_AI_CONFIG.DEFAULT_MAX_TOKENS,
        response_format: { type: 'text' },
      });

      return response.content.trim();
    } catch (error) {
      this.logger.warn(
        `Executive summary generation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return this.getFallbackExecutiveSummary(projectData);
    }
  }

  /**
   * Generate next steps action plan
   */
  async generateNextSteps(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
    benchmarkScores: BenchmarkScoresResponse,
  ): Promise<string> {
    this.logger.log('Generating next steps');

    const { tasks: fittedTasks } = this.fitTasksToContextWindow(tasksData);

    const systemPrompt = NEXT_STEPS_SYSTEM_PROMPT;
    const userPrompt = buildNextStepsUserPrompt(projectData, fittedTasks, benchmarkScores);

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    try {
      const response = await this.llmAdapter.chat({
        messages,
        temperature: INTEGRATION_AI_CONFIG.DEFAULT_TEMPERATURE,
        max_tokens: INTEGRATION_AI_CONFIG.DEFAULT_MAX_TOKENS,
        response_format: { type: 'text' },
        timeout: INTEGRATION_AI_CONFIG.NEXT_STEPS_TIMEOUT_MS,
      });

      return response.content.trim();
    } catch (error) {
      this.logger.warn(
        `Next steps generation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return this.getFallbackNextSteps();
    }
  }

  /**
   * Parse holistic analysis response from LLM
   */
  private parseHolisticAnalysisResponse(content: string): HolisticAnalysisResult {
    try {
      const parsed = parseJsonResponse<HolisticAnalysisResult>(
        content,
        this.logger,
      );

      // Validate against Zod schema — uses defaults for missing arrays
      const validated = HolisticAnalysisSchema.safeParse(parsed);
      if (validated.success) {
        return validated.data as HolisticAnalysisResult;
      }

      this.logger.warn(
        `Holistic analysis schema issues (falling back to raw): ${validated.error.issues.map((i) => i.message).join('; ')}`,
      );
      return {
        gaps: parsed.gaps || [],
        cross_references: parsed.cross_references || [],
        thematic_connections: parsed.thematic_connections || [],
        coherence_issues: parsed.coherence_issues || [],
      };
    } catch (error) {
      this.logger.warn(`Failed to parse holistic analysis: ${error instanceof Error ? error.message : String(error)}`);
      return {
        gaps: [],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      };
    }
  }

  /**
   * Get fallback executive summary when LLM fails
   */
  private getFallbackExecutiveSummary(projectData: ResearchProjectData): string {
    return `## Executive Summary

This comprehensive research report synthesizes findings from multiple specialized analyses, providing a holistic view of the project's viability, market potential, financial feasibility, and technical requirements.

### Project Overview
**${projectData.title}**

${projectData.description}

### Key Highlights
- Comprehensive analysis across multiple research dimensions
- Detailed findings from specialized expert agents
- Strategic recommendations for implementation

### Recommendations
1. Review all research sections for detailed findings
2. Consider benchmark scores for strategic planning
3. Follow next steps for implementation guidance`;
  }

  /**
   * Get fallback next steps when LLM fails
   */
  private getFallbackNextSteps(): string {
    return `## Next Steps

### Immediate Actions (0-3 months)
1. Review the complete research report
2. Validate key findings with stakeholders
3. Develop detailed implementation plan

### Short-term Milestones (3-6 months)
1. Begin MVP development
2. Secure necessary resources
3. Establish key partnerships

### Long-term Goals (6-12 months)
1. Launch product/service
2. Scale operations
3. Achieve market traction

### Resource Requirements
- Review research findings for specific requirements
- Consider budget and timeline constraints

### Risk Mitigation
- Address concerns identified in research
- Develop contingency plans
- Monitor market conditions`;
  }
}
