import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { ChatMessage } from '../llm/types/llm.types';
import {
  ResearchProjectData,
  TaskData,
  HolisticAnalysisResult,
  BenchmarkScoresResponse,
  BenchmarkScoreReasoning,
  SynthesisResults,
} from './types/integration-ai.types';
import {
  HOLISTIC_ANALYSIS_SYSTEM_PROMPT,
  EXECUTIVE_SUMMARY_SYSTEM_PROMPT,
  NEXT_STEPS_SYSTEM_PROMPT,
  BENCHMARK_SCORES_SYSTEM_PROMPT,
  buildHolisticAnalysisUserPrompt,
  buildExecutiveSummaryUserPrompt,
  buildNextStepsUserPrompt,
  buildBenchmarkScoresUserPrompt,
} from './prompts/integration-ai-prompts';

@Injectable()
export class IntegrationAIService {
  private readonly logger = new Logger(IntegrationAIService.name);

  // Configuration constants
  private readonly DEFAULT_TEMPERATURE = 0.3;
  private readonly DEFAULT_MAX_TOKENS = 8000;
  private readonly BENCHMARK_MAX_TOKENS = 4000;
  private readonly MAX_JSON_PARSE_RETRIES = 3;
  private readonly JSON_REPAIR_BASE_DELAY_MS = 1000;
  private readonly NEXT_STEPS_TIMEOUT_MS = 60000; // 60 seconds for next steps generation

  constructor(
    private readonly prisma: PrismaService,
    private readonly llmAdapter: LLMAdapterService,
  ) {}

  /**
   * Synthesize report with partial updates (for refinement flow)
   * Combines updated tasks with cached tasks and generates a new report
   * @param researchProjectId Research project ID
   * @param updatedTasks New/updated task data
   * @param cachedTasks Cached task data from previous version
   * @returns Synthesized markdown report
   */
  async synthesizeReportPartial(
    researchProjectId: string,
    updatedTasks: TaskData[],
    cachedTasks: TaskData[],
  ): Promise<string> {
    this.logger.log(`Starting partial synthesis for research project: ${researchProjectId}`);

    try {
      // Step 1: Load research project data
      const project = await this.prisma.researchProject.findUnique({
        where: { id: researchProjectId },
        select: {
          id: true,
          title: true,
          description: true,
          industry: true,
          targetLocations: true,
          constraints: true,
          budgetRange: true,
          timelineGoal: true,
        },
      });

      if (!project) {
        throw new Error(`Research project not found: ${researchProjectId}`);
      }

      const projectData: ResearchProjectData = {
        id: project.id,
        title: project.title,
        description: project.description,
        industry: project.industry,
        targetLocations: project.targetLocations,
        constraints: project.constraints,
        budgetRange: project.budgetRange,
        timelineGoal: project.timelineGoal,
      };

      // Step 2: Combine updated and cached tasks
      // Updated tasks take precedence (they're the refined versions)
      const taskMap = new Map<string, TaskData>();

      // First, add cached tasks
      for (const task of cachedTasks) {
        taskMap.set(task.taskName, task);
      }

      // Then, overwrite with updated tasks
      for (const task of updatedTasks) {
        taskMap.set(task.taskName, task);
      }

      const allTasksData = Array.from(taskMap.values()).sort((a, b) => {
        // Sort by taskId to maintain consistent order
        const aNum = parseInt(a.taskId.replace('ST-', '')) || 0;
        const bNum = parseInt(b.taskId.replace('ST-', '')) || 0;
        return aNum - bNum;
      });

      if (allTasksData.length === 0) {
        throw new Error('No tasks available for synthesis');
      }

      this.logger.log(`Combined ${allTasksData.length} tasks (${updatedTasks.length} updated, ${cachedTasks.length} cached)`);

      // Step 3: Perform synthesis (recalculate everything since sections changed)
      // This ensures executive summary and benchmark scores reflect the updated content
      const [holisticAnalysis, executiveSummary] = await Promise.all([
        this.performHolisticAnalysis(projectData, allTasksData),
        this.generateExecutiveSummary(projectData, allTasksData),
      ]);

      // Step 4: Calculate benchmark scores
      const benchmarkScores = await this.calculateBenchmarkScores(projectData, allTasksData);

      // Step 5: Store benchmark scores
      await this.storeBenchmarkScores(researchProjectId, benchmarkScores);

      // Step 6: Generate next steps
      const nextSteps = await this.generateNextSteps(projectData, allTasksData, benchmarkScores);

      // Step 7: Assemble final report
      const finalReport = this.assembleFinalReport(projectData, allTasksData, {
        holisticAnalysis,
        executiveSummary,
        nextSteps,
        benchmarkScores,
      });

      this.logger.log(`Successfully completed partial synthesis for project: ${researchProjectId}`);

      return finalReport;
    } catch (error) {
      this.logger.error(
        `Failed to synthesize report partially: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Synthesize all task outputs into a complete Master Research Report
   * @param researchProjectId Research project ID
   * @returns Synthesized markdown report
   */
  async synthesizeReport(researchProjectId: string): Promise<string> {
    this.logger.log(`Starting synthesis for research project: ${researchProjectId}`);

    try {
      // Step 1: Load research data
      const { projectData, tasksData } = await this.loadResearchData(researchProjectId);

      if (tasksData.length === 0) {
        throw new Error('No completed tasks found for synthesis');
      }

      this.logger.log(`Loaded ${tasksData.length} completed tasks`);

      // Step 2-3: Perform holistic analysis and generate executive summary in parallel
      // These two calls are independent and can run concurrently to reduce total time
      this.logger.log('Starting parallel execution: holistic analysis and executive summary');
      const [holisticAnalysis, executiveSummary] = await Promise.all([
        this.performHolisticAnalysis(projectData, tasksData),
        this.generateExecutiveSummary(projectData, tasksData),
      ]);

      // Step 4: Calculate benchmark scores (depends on task data, can run after parallel calls)
      const benchmarkScores = await this.calculateBenchmarkScores(projectData, tasksData);

      // Step 5: Store benchmark scores
      await this.storeBenchmarkScores(researchProjectId, benchmarkScores);

      // Step 6: Generate next steps (depends on benchmark scores)
      const nextSteps = await this.generateNextSteps(
        projectData,
        tasksData,
        benchmarkScores,
      );

      // Step 7: Assemble final report
      const finalReport = this.assembleFinalReport(
        projectData,
        tasksData,
        {
          holisticAnalysis,
          executiveSummary,
          nextSteps,
          benchmarkScores,
        },
      );

      this.logger.log(`Successfully synthesized report for project: ${researchProjectId}`);

      return finalReport;
    } catch (error) {
      this.logger.error(
        `Failed to synthesize report: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Load research project and all completed tasks
   */
  private async loadResearchData(researchProjectId: string): Promise<{
    projectData: ResearchProjectData;
    tasksData: TaskData[];
  }> {
    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      select: {
        id: true,
        title: true,
        description: true,
        industry: true,
        targetLocations: true,
        constraints: true,
        budgetRange: true,
        timelineGoal: true,
      },
    });

    if (!project) {
      throw new Error(`Research project not found: ${researchProjectId}`);
    }

    const tasks = await this.prisma.researchTask.findMany({
      where: {
        researchProjectId,
        status: 'completed',
      },
      orderBy: {
        taskId: 'asc',
      },
      select: {
        id: true,
        taskId: true,
        taskName: true,
        assignedAgent: true,
        resultData: true,
        markdownReport: true,
      },
    });

    const projectData: ResearchProjectData = {
      id: project.id,
      title: project.title,
      description: project.description,
      industry: project.industry,
      targetLocations: project.targetLocations,
      constraints: project.constraints,
      budgetRange: project.budgetRange,
      timelineGoal: project.timelineGoal,
    };

    const tasksData: TaskData[] = tasks.map((task) => ({
      id: task.id,
      taskId: task.taskId,
      taskName: task.taskName,
      assignedAgent: task.assignedAgent,
      resultData: task.resultData as any,
      markdownReport: task.markdownReport,
    }));

    return { projectData, tasksData };
  }

  /**
   * Perform holistic analysis of the entire document
   */
  private async performHolisticAnalysis(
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
        temperature: this.DEFAULT_TEMPERATURE,
        max_tokens: this.DEFAULT_MAX_TOKENS,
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
  private async generateExecutiveSummary(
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
        temperature: this.DEFAULT_TEMPERATURE,
        max_tokens: this.DEFAULT_MAX_TOKENS,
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
  private async generateNextSteps(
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
        temperature: this.DEFAULT_TEMPERATURE,
        max_tokens: this.DEFAULT_MAX_TOKENS,
        response_format: { type: 'text' },
        timeout: this.NEXT_STEPS_TIMEOUT_MS, // Increased timeout for next steps generation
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
   * Calculate benchmark scores with detailed reasoning
   * Includes retry logic for malformed JSON responses and rate limit handling
   */
  private async calculateBenchmarkScores(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): Promise<BenchmarkScoresResponse> {
    this.logger.log('Calculating benchmark scores');

    const systemPrompt = BENCHMARK_SCORES_SYSTEM_PROMPT;
    const userPrompt = buildBenchmarkScoresUserPrompt(projectData, tasksData);

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    let lastError: Error | null = null;

    // Retry logic for JSON parsing failures
    for (let attempt = 1; attempt <= this.MAX_JSON_PARSE_RETRIES; attempt++) {
      try {
        const response = await this.llmAdapter.chat({
          messages,
          temperature: this.DEFAULT_TEMPERATURE,
          max_tokens: this.BENCHMARK_MAX_TOKENS,
          response_format: { type: 'json_object' },
        });

        try {
          const scores = this.parseBenchmarkScoresResponse(response.content, attempt);
          this.validateBenchmarkScores(scores);
          return scores;
        } catch (parseError) {
          lastError = parseError instanceof Error ? parseError : new Error(String(parseError));
          
          if (attempt < this.MAX_JSON_PARSE_RETRIES) {
            const delayMs = this.JSON_REPAIR_BASE_DELAY_MS * attempt;
            this.logger.warn(
              `JSON parse attempt ${attempt} failed, retrying in ${delayMs}ms: ${lastError.message}`,
            );
            await this.delay(delayMs);
            continue;
          } else {
            this.logger.error(
              `All ${this.MAX_JSON_PARSE_RETRIES} JSON parse attempts failed. Last error: ${lastError.message}`,
            );
            throw lastError;
          }
        }
      } catch (error) {
        // Check if this is a rate limit or provider failure
        const errorMessage = error instanceof Error ? error.message : String(error);
        const isRateLimitError = errorMessage.includes('Rate limit') || errorMessage.includes('rate_limit');
        const isProviderError = errorMessage.includes('All LLM providers failed');

        if (isRateLimitError || isProviderError) {
          // For rate limits or provider failures, use fallback immediately
          this.logger.warn(
            `LLM provider failure (${errorMessage}), using fallback benchmark scores`,
          );
          return this.getFallbackBenchmarkScores();
        }

        if (error instanceof Error && error.message.includes('Invalid benchmark scores response')) {
          // This is a parse error, will be handled by retry logic above
          lastError = error;
          if (attempt < this.MAX_JSON_PARSE_RETRIES) {
            const delayMs = this.JSON_REPAIR_BASE_DELAY_MS * attempt;
            await this.delay(delayMs);
            continue;
          }
        }
        
        // For other non-parse errors, throw immediately
        this.logger.error(
          `Benchmark score calculation failed: ${errorMessage}`,
        );
        throw new Error(`Failed to calculate benchmark scores: ${errorMessage}`);
      }
    }

    // If we get here, all retries failed - return fallback scores
    this.logger.warn('All retries failed, returning fallback benchmark scores');
    return this.getFallbackBenchmarkScores();
  }

  /**
   * Store benchmark scores in database
   */
  private async storeBenchmarkScores(
    researchProjectId: string,
    benchmarkScores: BenchmarkScoresResponse,
  ): Promise<void> {
    this.logger.log('Storing benchmark scores');

    try {
      await this.prisma.benchmarkScore.create({
        data: {
          researchProjectId,
          marketViability: benchmarkScores.scores.market_viability,
          implementationDifficulty: benchmarkScores.scores.implementation_difficulty,
          competitiveAdvantage: benchmarkScores.scores.competitive_advantage,
          financialFeasibility: benchmarkScores.scores.financial_feasibility,
          overallSuccessProbability: benchmarkScores.scores.overall_success_probability,
          reasoning: benchmarkScores.reasoning as any,
        },
      });

      this.logger.log('Benchmark scores stored successfully');
    } catch (error) {
      this.logger.error(
        `Failed to store benchmark scores: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }

  /**
   * Assemble final report with all components
   */
  private assembleFinalReport(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
    synthesisResults: SynthesisResults,
  ): string {
    const sections: string[] = [];

    // Title Page
    sections.push(`# ${projectData.title}\n\n*Master Research Report*\n\n---\n\n`);

    // Executive Summary
    sections.push(`## Executive Summary\n\n${synthesisResults.executiveSummary}\n\n---\n\n`);

    // Table of Contents
    const toc = tasksData
      .map((task, index) => `${index + 1}. [${task.taskName}](#section-${index + 1})`)
      .join('\n');
    sections.push(`## Table of Contents\n\n${toc}\n\n---\n\n`);

    // Research Sections with Cross-References
    const sectionsWithCrossRefs = this.injectCrossReferences(
      tasksData,
      synthesisResults.holisticAnalysis,
    );
    sections.push(sectionsWithCrossRefs);

    // Benchmark Scores Summary
    sections.push(
      this.formatBenchmarkScoresSummary(synthesisResults.benchmarkScores),
    );

    // Next Steps
    sections.push(`## Next Steps\n\n${synthesisResults.nextSteps}\n\n---\n\n`);

    // Footer
    sections.push(
      `*Report generated on ${new Date().toISOString().split('T')[0]}*\n`,
    );

    return sections.join('\n');
  }

  /**
   * Inject cross-references into sections
   */
  private injectCrossReferences(
    tasksData: TaskData[],
    holisticAnalysis: HolisticAnalysisResult,
  ): string {
    const sections: string[] = [];

    tasksData.forEach((task, index) => {
      const sectionNumber = index + 1;
      let sectionContent = task.markdownReport || '';

      // Add cross-references based on holistic analysis
      const relevantCrossRefs = holisticAnalysis.cross_references.filter(
        (ref) => ref.from_section === task.taskName || ref.to_section === task.taskName,
      );

      if (relevantCrossRefs.length > 0) {
        const crossRefText = relevantCrossRefs
          .map((ref) => {
            const targetSectionIndex = tasksData.findIndex(
              (t) => t.taskName === ref.to_section,
            );
            if (targetSectionIndex >= 0) {
              return `> **See also:** [${ref.to_section}](#section-${targetSectionIndex + 1}) - ${ref.reason}`;
            }
            return null;
          })
          .filter(Boolean)
          .join('\n');

        if (crossRefText) {
          sectionContent = `${sectionContent}\n\n${crossRefText}\n`;
        }
      }

      sections.push(
        `## Section ${sectionNumber}: ${task.taskName}\n\n${sectionContent}\n\n---\n\n`,
      );
    });

    return sections.join('\n');
  }

  /**
   * Format benchmark scores summary
   * Handles malformed data gracefully with defensive checks
   */
  private formatBenchmarkScoresSummary(scores: BenchmarkScoresResponse): string {
    const summary = `## Benchmark Scores\n\n`;
    const scoreTable = `| Dimension | Score | Assessment |
|-----------|-------|------------|
| Market Viability | ${scores.scores.market_viability}/10 | ${this.getScoreAssessment(scores.scores.market_viability)} |
| Implementation Difficulty | ${scores.scores.implementation_difficulty}/10 | ${this.getDifficultyAssessment(scores.scores.implementation_difficulty)} |
| Competitive Advantage | ${scores.scores.competitive_advantage}/10 | ${this.getScoreAssessment(scores.scores.competitive_advantage)} |
| Financial Feasibility | ${scores.scores.financial_feasibility}/10 | ${this.getScoreAssessment(scores.scores.financial_feasibility)} |
| Overall Success Probability | ${scores.scores.overall_success_probability}/10 | ${this.getScoreAssessment(scores.scores.overall_success_probability)} |

### Detailed Analysis

${Object.entries(scores.reasoning || {})
  .map(([key, value]) => {
    // Defensive checks for malformed data after JSON repair
    if (!value || typeof value !== 'object') {
      this.logger.warn(`Invalid reasoning structure for ${key}, using fallback`);
      return `#### ${this.formatDimensionName(key)}\n\n**Score: N/A**\n\n*Reasoning data unavailable*\n\n`;
    }

    const score = typeof value.score === 'number' ? value.score : 'N/A';
    const factors = Array.isArray(value.factors) ? value.factors : [];
    const evidence = Array.isArray(value.evidence) ? value.evidence : [];
    const concerns = Array.isArray(value.concerns) ? value.concerns : [];

    return `#### ${this.formatDimensionName(key)}\n\n**Score: ${score}/10**\n\n**Key Factors:**\n${factors.length > 0 ? factors.map((f) => `- ${f}`).join('\n') : '*No factors available*'}\n\n**Supporting Evidence:**\n${evidence.length > 0 ? evidence.map((e) => `- ${e}`).join('\n') : '*No evidence available*'}\n\n${concerns.length > 0 ? `**Concerns:**\n${concerns.map((c) => `- ${c}`).join('\n')}\n\n` : ''}`;
  })
  .join('\n')}
`;

    return summary + scoreTable + '\n---\n\n';
  }

  private getScoreAssessment(score: number): string {
    if (score >= 8) return 'Excellent';
    if (score >= 6) return 'Good';
    if (score >= 4) return 'Moderate';
    return 'Needs Improvement';
  }

  private getDifficultyAssessment(score: number): string {
    // For implementation_difficulty, higher = more difficult
    if (score >= 8) return 'Very Difficult';
    if (score >= 6) return 'Moderately Difficult';
    if (score >= 4) return 'Moderate';
    return 'Relatively Easy';
  }

  private formatDimensionName(key: string): string {
    return key
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  // Prompt builders


  // ============================================================================
  // Response Parsing Methods
  // ============================================================================

  private parseHolisticAnalysisResponse(content: string): HolisticAnalysisResult {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned) as HolisticAnalysisResult;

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

  private parseBenchmarkScoresResponse(content: string, attempt: number = 1): BenchmarkScoresResponse {
    try {
      let cleaned = this.cleanJsonResponse(content);
      
      // Apply JSON repair logic (same pattern as ProjectManagerAIService)
      cleaned = this.validateAndFixJson(cleaned);
      
      const parsed = JSON.parse(cleaned) as BenchmarkScoresResponse;

      if (!parsed.scores || !parsed.reasoning) {
        throw new Error('Invalid benchmark scores response structure');
      }

      // Validate structure integrity after parsing
      const validated = this.validateAndNormalizeBenchmarkScores(parsed);
      return validated;
    } catch (error) {
      // Log detailed error information for debugging
      const errorMessage = error instanceof Error ? error.message : String(error);
      const contentPreview = content.substring(0, 500);
      const contentLength = content.length;
      
      this.logger.error(
        `Failed to parse benchmark scores (attempt ${attempt}): ${errorMessage}. Content length: ${contentLength}, Preview: ${contentPreview}...`,
      );
      
      throw new Error(`Invalid benchmark scores response: ${errorMessage}`);
    }
  }

  private validateBenchmarkScores(scores: BenchmarkScoresResponse): void {
    const scoreValues = [
      scores.scores.market_viability,
      scores.scores.implementation_difficulty,
      scores.scores.competitive_advantage,
      scores.scores.financial_feasibility,
      scores.scores.overall_success_probability,
    ];

    for (const score of scoreValues) {
      if (typeof score !== 'number' || score < 1 || score > 10) {
        throw new Error(`Invalid benchmark score: ${score}. Must be between 1 and 10.`);
      }
    }
  }

  /**
   * Validate and normalize benchmark scores structure
   * Ensures all required fields exist and are properly typed after JSON repair
   */
  private validateAndNormalizeBenchmarkScores(
    scores: Partial<BenchmarkScoresResponse>,
  ): BenchmarkScoresResponse {
    const requiredDimensions = [
      'market_viability',
      'implementation_difficulty',
      'competitive_advantage',
      'financial_feasibility',
      'overall_success_probability',
    ];

    // Ensure scores object exists
    const normalizedScores: BenchmarkScoresResponse['scores'] = {
      market_viability: 5,
      implementation_difficulty: 5,
      competitive_advantage: 5,
      financial_feasibility: 5,
      overall_success_probability: 5,
    };

    // Normalize scores
    if (scores.scores) {
      for (const dimension of requiredDimensions) {
        const score = scores.scores[dimension as keyof typeof scores.scores];
        if (typeof score === 'number' && score >= 1 && score <= 10) {
          normalizedScores[dimension as keyof typeof normalizedScores] = score;
        }
      }
    }

    // Normalize reasoning
    const normalizedReasoning: BenchmarkScoresResponse['reasoning'] = {
      market_viability: this.normalizeReasoningEntry(scores.reasoning?.market_viability),
      implementation_difficulty: this.normalizeReasoningEntry(
        scores.reasoning?.implementation_difficulty,
      ),
      competitive_advantage: this.normalizeReasoningEntry(scores.reasoning?.competitive_advantage),
      financial_feasibility: this.normalizeReasoningEntry(scores.reasoning?.financial_feasibility),
      overall_success_probability: this.normalizeReasoningEntry(
        scores.reasoning?.overall_success_probability,
      ),
    };

    return {
      scores: normalizedScores,
      reasoning: normalizedReasoning,
    };
  }

  /**
   * Normalize a single reasoning entry, ensuring all required fields exist
   */
  private normalizeReasoningEntry(
    entry: any,
  ): BenchmarkScoreReasoning {
    if (!entry || typeof entry !== 'object') {
      return {
        score: 5,
        factors: ['Reasoning data unavailable'],
        evidence: ['Data structure was incomplete'],
        concerns: ['Unable to parse complete reasoning'],
      };
    }

    return {
      score: typeof entry.score === 'number' && entry.score >= 1 && entry.score <= 10
        ? entry.score
        : 5,
      factors: Array.isArray(entry.factors)
        ? entry.factors.filter((f: any) => typeof f === 'string')
        : [],
      evidence: Array.isArray(entry.evidence)
        ? entry.evidence.filter((e: any) => typeof e === 'string')
        : [],
      concerns: Array.isArray(entry.concerns)
        ? entry.concerns.filter((c: any) => typeof c === 'string')
        : [],
    };
  }

  private cleanJsonResponse(content: string): string {
    let cleaned = content.trim();

    // Remove markdown code blocks (```json ... ``` or ``` ... ```)
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, '');
    cleaned = cleaned.replace(/\n?```\s*$/i, '');

    // If still wrapped in code blocks, try more aggressive cleaning
    const jsonMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (jsonMatch && jsonMatch[1]) {
      cleaned = jsonMatch[1].trim();
    }

    return cleaned.trim();
  }

  /**
   * Validate and fix JSON structure
   * Handles unclosed brackets, braces, and unterminated strings
   */
  private validateAndFixJson(content: string): string {
    let fixed = content.trim();

    // Count braces and brackets (ignoring those inside strings)
    let openBraces = 0;
    let closeBraces = 0;
    let openBrackets = 0;
    let closeBrackets = 0;
    let insideString = false;
    let escapeNext = false;
    let lastValidPosition = 0;

    for (let i = 0; i < fixed.length; i++) {
      const char = fixed[i];

      if (escapeNext) {
        escapeNext = false;
        continue;
      }

      if (char === '\\') {
        escapeNext = true;
        continue;
      }

      if (char === '"') {
        insideString = !insideString;
        if (!insideString) {
          // String was properly closed, mark this as a valid position
          lastValidPosition = i + 1;
        }
        continue;
      }

      if (!insideString) {
        if (char === '{') {
          openBraces++;
          lastValidPosition = i + 1;
        } else if (char === '}') {
          closeBraces++;
          lastValidPosition = i + 1;
        } else if (char === '[') {
          openBrackets++;
          lastValidPosition = i + 1;
        } else if (char === ']') {
          closeBrackets++;
          lastValidPosition = i + 1;
        }
      }
    }

    // If we're still inside a string at the end, truncate at last valid position
    if (insideString) {
      this.logger.warn(
        `JSON contains unterminated string. Truncating at position ${lastValidPosition} (original length: ${fixed.length})`,
      );
      fixed = fixed.substring(0, lastValidPosition);
      
      // Re-count after truncation
      openBraces = 0;
      closeBraces = 0;
      openBrackets = 0;
      closeBrackets = 0;
      insideString = false;
      escapeNext = false;

      for (let i = 0; i < fixed.length; i++) {
        const char = fixed[i];
        if (escapeNext) {
          escapeNext = false;
          continue;
        }
        if (char === '\\') {
          escapeNext = true;
          continue;
        }
        if (char === '"') {
          insideString = !insideString;
          continue;
        }
        if (!insideString) {
          if (char === '{') openBraces++;
          else if (char === '}') closeBraces++;
          else if (char === '[') openBrackets++;
          else if (char === ']') closeBrackets++;
        }
      }
    }

    // Fix unclosed structures
    if (openBraces > closeBraces) {
      this.logger.warn(
        `JSON appears incomplete: ${openBraces} open braces vs ${closeBraces} close braces. Attempting to close...`,
      );
      const missingBraces = openBraces - closeBraces;
      // Remove any trailing comma before adding closing braces
      fixed = fixed.replace(/,\s*$/, '');
      fixed += '}'.repeat(missingBraces);
    }

    if (openBrackets > closeBrackets) {
      this.logger.warn(
        `JSON appears incomplete: ${openBrackets} open brackets vs ${closeBrackets} close brackets. Attempting to close...`,
      );
      const missingBrackets = openBrackets - closeBrackets;
      // Remove any trailing comma before adding closing brackets
      fixed = fixed.replace(/,\s*$/, '');
      fixed += ']'.repeat(missingBrackets);
    }

    // Remove trailing commas before closing braces/brackets
    fixed = fixed.replace(/,(\s*[}\]])/g, '$1');

    return fixed;
  }

  /**
   * Delay helper for retry logic
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Get fallback benchmark scores when all parsing attempts fail
   */
  private getFallbackBenchmarkScores(): BenchmarkScoresResponse {
    this.logger.warn('Using fallback benchmark scores due to parsing failures');
    
    return {
      scores: {
        market_viability: 5.0,
        implementation_difficulty: 5.0,
        competitive_advantage: 5.0,
        financial_feasibility: 5.0,
        overall_success_probability: 5.0,
      },
      reasoning: {
        market_viability: {
          score: 5.0,
          factors: ['Unable to parse LLM response'],
          evidence: ['JSON parsing failed after multiple retry attempts'],
          concerns: ['Scores are fallback values and may not reflect actual analysis'],
        },
        implementation_difficulty: {
          score: 5.0,
          factors: ['Unable to parse LLM response'],
          evidence: ['JSON parsing failed after multiple retry attempts'],
          concerns: ['Scores are fallback values and may not reflect actual analysis'],
        },
        competitive_advantage: {
          score: 5.0,
          factors: ['Unable to parse LLM response'],
          evidence: ['JSON parsing failed after multiple retry attempts'],
          concerns: ['Scores are fallback values and may not reflect actual analysis'],
        },
        financial_feasibility: {
          score: 5.0,
          factors: ['Unable to parse LLM response'],
          evidence: ['JSON parsing failed after multiple retry attempts'],
          concerns: ['Scores are fallback values and may not reflect actual analysis'],
        },
        overall_success_probability: {
          score: 5.0,
          factors: ['Unable to parse LLM response'],
          evidence: ['JSON parsing failed after multiple retry attempts'],
          concerns: ['Scores are fallback values and may not reflect actual analysis'],
        },
      },
    };
  }

  // ============================================================================
  // JSON Processing Utilities
  // ============================================================================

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
