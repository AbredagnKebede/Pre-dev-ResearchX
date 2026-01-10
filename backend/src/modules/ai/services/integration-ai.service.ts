import { Injectable, Logger } from '@nestjs/common';
import {
  ResearchProjectData,
  TaskData,
  SynthesisResults,
} from './types/integration-ai.types';
import { ResearchDataRepository } from './repositories/research-data.repository';
import { SynthesisOrchestrator } from './orchestrators/synthesis.orchestrator';
import { BenchmarkScoreService } from './services/benchmark-score.service';
import { ReportFormatter } from './formatters/report.formatter';

/**
 * Integration AI Service
 * 
 * Orchestrates the synthesis of research task outputs into a complete Master Research Report.
 * This service coordinates between data loading, LLM orchestration, benchmark scoring,
 * and report formatting to produce the final synthesized report.
 * 
 * Responsibilities:
 * - Coordinate the synthesis workflow
 * - Handle both full and partial synthesis flows
 * - Manage dependencies between synthesis steps
 */
@Injectable()
export class IntegrationAIService {
  private readonly logger = new Logger(IntegrationAIService.name);

  constructor(
    private readonly dataRepository: ResearchDataRepository,
    private readonly synthesisOrchestrator: SynthesisOrchestrator,
    private readonly benchmarkScoreService: BenchmarkScoreService,
    private readonly reportFormatter: ReportFormatter,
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
      const projectData = await this.dataRepository.loadProjectData(researchProjectId);

      // Step 2: Combine updated and cached tasks
      // Updated tasks take precedence (they're the refined versions)
      const allTasksData = this.dataRepository.combineTasks(updatedTasks, cachedTasks);

      if (allTasksData.length === 0) {
        throw new Error('No tasks available for synthesis');
      }

      this.logger.log(`Combined ${allTasksData.length} tasks (${updatedTasks.length} updated, ${cachedTasks.length} cached)`);

      // Step 3: Perform synthesis (recalculate everything since sections changed)
      // This ensures executive summary and benchmark scores reflect the updated content
      const synthesisResults = await this.performSynthesis(projectData, allTasksData);

      // Step 4: Store benchmark scores
      await this.benchmarkScoreService.storeBenchmarkScores(researchProjectId, synthesisResults.benchmarkScores);

      // Step 5: Assemble final report
      const finalReport = this.reportFormatter.assembleFinalReport(
        projectData,
        allTasksData,
        synthesisResults,
      );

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
      const { projectData, tasksData } = await this.dataRepository.loadResearchData(researchProjectId);

      if (tasksData.length === 0) {
        throw new Error('No completed tasks found for synthesis');
      }

      this.logger.log(`Loaded ${tasksData.length} completed tasks`);

      // Step 2: Perform synthesis
      const synthesisResults = await this.performSynthesis(projectData, tasksData);

      // Step 3: Store benchmark scores
      await this.benchmarkScoreService.storeBenchmarkScores(researchProjectId, synthesisResults.benchmarkScores);

      // Step 4: Assemble final report
      const finalReport = this.reportFormatter.assembleFinalReport(
        projectData,
        tasksData,
        synthesisResults,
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
   * Perform the core synthesis workflow
   * Orchestrates parallel and sequential LLM calls to generate all synthesis components
   */
  private async performSynthesis(
    projectData: ResearchProjectData,
    tasksData: TaskData[],
  ): Promise<SynthesisResults> {
    // Step 1: Perform holistic analysis and generate executive summary in parallel
    // These two calls are independent and can run concurrently to reduce total time
    this.logger.log('Starting parallel execution: holistic analysis and executive summary');
    const [holisticAnalysis, executiveSummary] = await Promise.all([
      this.synthesisOrchestrator.performHolisticAnalysis(projectData, tasksData),
      this.synthesisOrchestrator.generateExecutiveSummary(projectData, tasksData),
    ]);

    // Step 2: Calculate benchmark scores (depends on task data, can run after parallel calls)
    const benchmarkScores = await this.benchmarkScoreService.calculateBenchmarkScores(
      projectData,
      tasksData,
    );

    // Step 3: Generate next steps (depends on benchmark scores)
    const nextSteps = await this.synthesisOrchestrator.generateNextSteps(
      projectData,
      tasksData,
      benchmarkScores,
    );

    return {
      holisticAnalysis,
      executiveSummary,
      nextSteps,
      benchmarkScores,
    };
  }
}
