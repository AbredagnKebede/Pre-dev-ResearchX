import { Injectable, Logger } from '@nestjs/common';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { ChatMessage } from '../../llm/types/llm.types';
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

/**
 * Service responsible for orchestrating LLM calls for synthesis
 * Separates LLM orchestration from business logic
 */
@Injectable()
export class SynthesisOrchestrator {
  private readonly logger = new Logger(SynthesisOrchestrator.name);

  constructor(private readonly llmAdapter: LLMAdapterService) {}

  /**
   * Perform holistic analysis of the entire document
   */
  async performHolisticAnalysis(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): Promise<HolisticAnalysisResult> {
    this.logger.log('Performing holistic analysis');

    const systemPrompt = HOLISTIC_ANALYSIS_SYSTEM_PROMPT;
    const userPrompt = buildHolisticAnalysisUserPrompt(projectData, tasksData);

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

    const systemPrompt = EXECUTIVE_SUMMARY_SYSTEM_PROMPT;
    const userPrompt = buildExecutiveSummaryUserPrompt(projectData, tasksData);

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

    const systemPrompt = NEXT_STEPS_SYSTEM_PROMPT;
    const userPrompt = buildNextStepsUserPrompt(projectData, tasksData, benchmarkScores);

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
