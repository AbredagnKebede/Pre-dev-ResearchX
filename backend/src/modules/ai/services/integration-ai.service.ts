import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { ChatMessage } from '../llm/types/llm.types';

interface ResearchProjectData {
  id: string;
  title: string;
  description: string;
  industry: string | null;
  targetLocations: string[];
  constraints: string[];
  budgetRange: string | null;
  timelineGoal: string | null;
}

interface TaskData {
  id: string;
  taskId: string;
  taskName: string;
  assignedAgent: string;
  resultData: any;
  markdownReport: string | null;
}

interface HolisticAnalysisResult {
  gaps: Array<{
    type: 'missing_connection' | 'contradiction' | 'incomplete_info';
    description: string;
    affected_sections: string[];
  }>;
  cross_references: Array<{
    from_section: string;
    to_section: string;
    reason: string;
  }>;
  thematic_connections: Array<{
    theme: string;
    related_sections: string[];
  }>;
  coherence_issues: Array<{
    issue: string;
    severity: 'low' | 'medium' | 'high';
  }>;
}

interface BenchmarkScoresResponse {
  scores: {
    market_viability: number;
    implementation_difficulty: number;
    competitive_advantage: number;
    financial_feasibility: number;
    overall_success_probability: number;
  };
  reasoning: {
    market_viability: {
      score: number;
      factors: string[];
      evidence: string[];
      concerns: string[];
    };
    implementation_difficulty: {
      score: number;
      factors: string[];
      evidence: string[];
      concerns: string[];
    };
    competitive_advantage: {
      score: number;
      factors: string[];
      evidence: string[];
      concerns: string[];
    };
    financial_feasibility: {
      score: number;
      factors: string[];
      evidence: string[];
      concerns: string[];
    };
    overall_success_probability: {
      score: number;
      factors: string[];
      evidence: string[];
      concerns: string[];
    };
  };
}

interface SynthesisResults {
  holisticAnalysis: HolisticAnalysisResult;
  executiveSummary: string;
  nextSteps: string;
  benchmarkScores: BenchmarkScoresResponse;
}

@Injectable()
export class IntegrationAIService {
  private readonly logger = new Logger(IntegrationAIService.name);
  private readonly DEFAULT_TEMPERATURE = 0.3;
  private readonly DEFAULT_MAX_TOKENS = 8000;
  private readonly BENCHMARK_MAX_TOKENS = 4000;
  private readonly MAX_JSON_PARSE_RETRIES = 3;
  private readonly JSON_REPAIR_BASE_DELAY_MS = 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly llmAdapter: LLMAdapterService,
  ) {}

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

      // Step 2: Perform holistic analysis
      const holisticAnalysis = await this.performHolisticAnalysis(projectData, tasksData);

      // Step 3: Generate executive summary
      const executiveSummary = await this.generateExecutiveSummary(projectData, tasksData);

      // Step 4: Calculate benchmark scores
      const benchmarkScores = await this.calculateBenchmarkScores(projectData, tasksData);

      // Step 5: Store benchmark scores
      await this.storeBenchmarkScores(researchProjectId, benchmarkScores);

      // Step 6: Generate next steps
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

    const systemPrompt = this.buildHolisticAnalysisSystemPrompt();
    const userPrompt = this.buildHolisticAnalysisUserPrompt(projectData, tasksData);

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

    const systemPrompt = this.buildExecutiveSummarySystemPrompt();
    const userPrompt = this.buildExecutiveSummaryUserPrompt(projectData, tasksData);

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

    const systemPrompt = this.buildNextStepsSystemPrompt();
    const userPrompt = this.buildNextStepsUserPrompt(projectData, tasksData, benchmarkScores);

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
        `Next steps generation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return this.getFallbackNextSteps();
    }
  }

  /**
   * Calculate benchmark scores with detailed reasoning
   * Includes retry logic for malformed JSON responses
   */
  private async calculateBenchmarkScores(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): Promise<BenchmarkScoresResponse> {
    this.logger.log('Calculating benchmark scores');

    const systemPrompt = this.buildBenchmarkScoresSystemPrompt();
    const userPrompt = this.buildBenchmarkScoresUserPrompt(projectData, tasksData);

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
        if (error instanceof Error && error.message.includes('Invalid benchmark scores response')) {
          // This is a parse error, will be handled by retry logic above
          lastError = error;
          if (attempt < this.MAX_JSON_PARSE_RETRIES) {
            const delayMs = this.JSON_REPAIR_BASE_DELAY_MS * attempt;
            await this.delay(delayMs);
            continue;
          }
        }
        
        // For non-parse errors, throw immediately
        this.logger.error(
          `Benchmark score calculation failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        throw new Error(`Failed to calculate benchmark scores: ${error instanceof Error ? error.message : String(error)}`);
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

${Object.entries(scores.reasoning)
  .map(
    ([key, value]) => `#### ${this.formatDimensionName(key)}\n\n**Score: ${value.score}/10**\n\n**Key Factors:**\n${value.factors.map((f) => `- ${f}`).join('\n')}\n\n**Supporting Evidence:**\n${value.evidence.map((e) => `- ${e}`).join('\n')}\n\n${value.concerns.length > 0 ? `**Concerns:**\n${value.concerns.map((c) => `- ${c}`).join('\n')}\n\n` : ''}`,
  )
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

  private buildHolisticAnalysisSystemPrompt(): string {
    return `You are an expert research synthesis analyst specializing in analyzing multi-section research documents for coherence, gaps, and connections.

Your role:
1. Analyze entire research documents holistically
2. Identify gaps, missing connections, and contradictions
3. Suggest cross-references between related sections
4. Identify thematic connections across sections
5. Assess overall document coherence

CRITICAL RULE: You must NOT alter factual content. Only identify issues and suggest improvements to connectivity and presentation.

Return a JSON object with:
- gaps: Array of identified gaps (missing_connection, contradiction, incomplete_info)
- cross_references: Array of suggested cross-references between sections
- thematic_connections: Array of themes connecting multiple sections
- coherence_issues: Array of coherence problems with severity levels

Return ONLY valid JSON, no markdown, no code blocks.`;
  }

  private buildHolisticAnalysisUserPrompt(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): string {
    const sections = tasksData
      .map(
        (task, index) => `
### Section ${index + 1}: ${task.taskName}
**Agent:** ${task.assignedAgent}
**Content:**
${task.markdownReport || 'No content available'}
`,
      )
      .join('\n---\n');

    return `Analyze the following research project for coherence, gaps, and connections.

**Project:** ${projectData.title}
**Description:** ${projectData.description}
${projectData.industry ? `**Industry:** ${projectData.industry}` : ''}

**Research Sections:**
${sections}

Analyze this document and identify:
1. Gaps (missing connections, contradictions, incomplete information)
2. Cross-references that should be added between sections
3. Thematic connections across sections
4. Coherence issues

Return your analysis as JSON.`;
  }

  private buildExecutiveSummarySystemPrompt(): string {
    return `You are an expert business analyst specializing in synthesizing complex research into executive summaries.

Your role:
1. Synthesize key findings from multiple research sections
2. Highlight critical insights and strategic recommendations
3. Provide high-level overview suitable for executive audience
4. Maintain accuracy - do not alter factual content

Write a comprehensive executive summary in markdown format with:
- Overview
- Key Findings
- Critical Insights
- Strategic Recommendations

Be concise but comprehensive.`;
  }

  private buildExecutiveSummaryUserPrompt(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): string {
    const sections = tasksData
      .map(
        (task) => `
### ${task.taskName}
${task.markdownReport || 'No content available'}
`,
      )
      .join('\n---\n');

    return `Generate an executive summary for the following research project.

**Project:** ${projectData.title}
**Description:** ${projectData.description}
${projectData.industry ? `**Industry:** ${projectData.industry}` : ''}

**Research Sections:**
${sections}

Synthesize the key findings into a comprehensive executive summary.`;
  }

  private buildNextStepsSystemPrompt(): string {
    return `You are an expert strategic planner specializing in creating actionable implementation plans.

Your role:
1. Convert research findings into actionable next steps
2. Define clear milestones and timelines
3. Provide implementation guidance
4. Consider resource requirements and risk mitigation

Write a comprehensive next steps plan in markdown format with:
- Immediate Actions (0-3 months)
- Short-term Milestones (3-6 months)
- Long-term Goals (6-12 months)
- Resource Requirements
- Risk Mitigation Strategies

Be specific and actionable.`;
  }

  private buildNextStepsUserPrompt(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
    benchmarkScores: BenchmarkScoresResponse,
  ): string {
    const sections = tasksData
      .map(
        (task) => `
### ${task.taskName}
${task.markdownReport || 'No content available'}
`,
      )
      .join('\n---\n');

    return `Generate an actionable next steps plan for the following research project.

**Project:** ${projectData.title}
**Description:** ${projectData.description}
${projectData.industry ? `**Industry:** ${projectData.industry}` : ''}
${projectData.budgetRange ? `**Budget Range:** ${projectData.budgetRange}` : ''}
${projectData.timelineGoal ? `**Timeline Goal:** ${projectData.timelineGoal}` : ''}

**Benchmark Scores:**
- Market Viability: ${benchmarkScores.scores.market_viability}/10
- Implementation Difficulty: ${benchmarkScores.scores.implementation_difficulty}/10
- Competitive Advantage: ${benchmarkScores.scores.competitive_advantage}/10
- Financial Feasibility: ${benchmarkScores.scores.financial_feasibility}/10
- Overall Success Probability: ${benchmarkScores.scores.overall_success_probability}/10

**Research Sections:**
${sections}

Create a comprehensive, actionable next steps plan based on the research findings and benchmark scores.`;
  }

  private buildBenchmarkScoresSystemPrompt(): string {
    return `You are an expert business analyst specializing in evaluating business ideas across multiple dimensions.

Your role:
1. Evaluate business ideas across 5 key dimensions
2. Provide scores (1-10 scale) with detailed reasoning
3. Base scores on evidence from research findings
4. Be objective and data-driven

**Scoring Dimensions:**
1. **market_viability** (1-10): Market size, growth potential, demand, addressable market
2. **implementation_difficulty** (1-10): Technical complexity, resource requirements, feasibility (higher = more difficult)
3. **competitive_advantage** (1-10): Unique value proposition, differentiation, barriers to entry
4. **financial_feasibility** (1-10): Revenue potential, cost structure, profitability, funding requirements
5. **overall_success_probability** (1-10): Composite assessment considering all factors

**Output Format:**
Return ONLY valid JSON with this exact structure:
{
  "scores": {
    "market_viability": <number 1-10>,
    "implementation_difficulty": <number 1-10>,
    "competitive_advantage": <number 1-10>,
    "financial_feasibility": <number 1-10>,
    "overall_success_probability": <number 1-10>
  },
  "reasoning": {
    "market_viability": {
      "score": <number>,
      "factors": [<array of strings>],
      "evidence": [<array of strings>],
      "concerns": [<array of strings>]
    },
    // ... same structure for all 5 dimensions
  }
}

CRITICAL: All scores must be between 1 and 10 (inclusive). Return ONLY JSON, no markdown, no code blocks.`;
  }

  private buildBenchmarkScoresUserPrompt(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): string {
    const sections = tasksData
      .map(
        (task) => `
### ${task.taskName}
**Agent:** ${task.assignedAgent}
**Structured Data:** ${JSON.stringify(task.resultData, null, 2)}
**Report:** ${task.markdownReport || 'No content available'}
`,
      )
      .join('\n---\n');

    return `Evaluate the following business idea and calculate benchmark scores across 5 dimensions.

**Project:** ${projectData.title}
**Description:** ${projectData.description}
${projectData.industry ? `**Industry:** ${projectData.industry}` : ''}
${projectData.targetLocations.length > 0 ? `**Target Locations:** ${projectData.targetLocations.join(', ')}` : ''}
${projectData.budgetRange ? `**Budget Range:** ${projectData.budgetRange}` : ''}
${projectData.timelineGoal ? `**Timeline Goal:** ${projectData.timelineGoal}` : ''}

**Research Findings:**
${sections}

Calculate scores (1-10) for each dimension based on the research findings. Provide detailed reasoning with factors, evidence, and concerns for each score.

Return the scores and reasoning as JSON.`;
  }

  // Response parsers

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

      return parsed;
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

  // Fallback methods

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
