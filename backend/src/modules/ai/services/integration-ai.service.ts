import { Injectable, Logger } from '@nestjs/common';
import {
  ResearchProjectData,
  TaskData,
  HolisticAnalysisResult,
  SynthesisResults,
  SynthesisComponentResult,
  SynthesisQualityResult,
  SynthesisReportResult,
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
  private readonly runSynthesisComponentsInParallel =
    process.env.SYNTHESIS_PARALLEL_COMPONENTS === 'true';

  constructor(
    private readonly dataRepository: ResearchDataRepository,
    private readonly synthesisOrchestrator: SynthesisOrchestrator,
    private readonly benchmarkScoreService: BenchmarkScoreService,
    private readonly reportFormatter: ReportFormatter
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
    cachedTasks: TaskData[]
  ): Promise<string> {
    return (
      await this.synthesizeReportPartialDetailed(
        researchProjectId,
        updatedTasks,
        cachedTasks
      )
    ).markdownReport;
  }

  async synthesizeReportPartialDetailed(
    researchProjectId: string,
    updatedTasks: TaskData[],
    cachedTasks: TaskData[]
  ): Promise<SynthesisReportResult> {
    this.logger.log(
      `Starting partial synthesis for research project: ${researchProjectId}`
    );

    try {
      // Step 1: Load research project data
      const projectData =
        await this.dataRepository.loadProjectData(researchProjectId);

      // Step 2: Combine updated and cached tasks
      // Updated tasks take precedence (they're the refined versions)
      const allTasksData = this.dataRepository.combineTasks(
        updatedTasks,
        cachedTasks
      );

      if (allTasksData.length === 0) {
        throw new Error('No tasks available for synthesis');
      }

      this.logger.log(
        `Combined ${allTasksData.length} tasks (${updatedTasks.length} updated, ${cachedTasks.length} cached)`
      );

      // Step 3: Perform synthesis (recalculate everything since sections changed)
      // This ensures executive summary and benchmark scores reflect the updated content
      const synthesisResults = await this.performSynthesis(
        projectData,
        allTasksData
      );

      // Step 4: Assemble final report. Benchmark persistence is owned by the
      // report-version writer because scores are version-scoped.
      const finalReport = this.reportFormatter.assembleFinalReport(
        projectData,
        allTasksData,
        synthesisResults
      );

      this.logger.log(
        `Successfully completed partial synthesis for project: ${researchProjectId}`
      );

      return {
        markdownReport: finalReport,
        synthesisResults,
      };
    } catch (error) {
      this.logger.error(
        `Failed to synthesize report partially: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined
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
    return (await this.synthesizeReportDetailed(researchProjectId))
      .markdownReport;
  }

  async synthesizeReportDetailed(
    researchProjectId: string
  ): Promise<SynthesisReportResult> {
    this.logger.log(
      `Starting synthesis for research project: ${researchProjectId}`
    );

    try {
      // Step 1: Load research data
      const { projectData, tasksData } =
        await this.dataRepository.loadResearchData(researchProjectId);

      if (tasksData.length === 0) {
        throw new Error('No completed tasks found for synthesis');
      }

      this.logger.log(`Loaded ${tasksData.length} completed tasks`);

      // Step 2: Perform synthesis
      const synthesisResults = await this.performSynthesis(
        projectData,
        tasksData
      );

      // Step 3: Assemble final report. Benchmark persistence is owned by the
      // report-version writer because scores are version-scoped.
      const finalReport = this.reportFormatter.assembleFinalReport(
        projectData,
        tasksData,
        synthesisResults
      );

      this.logger.log(
        `Successfully synthesized report for project: ${researchProjectId}`
      );

      return {
        markdownReport: finalReport,
        synthesisResults,
      };
    } catch (error) {
      this.logger.error(
        `Failed to synthesize report: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined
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
    tasksData: TaskData[]
  ): Promise<SynthesisResults> {
    const [holisticAnalysisComponent, executiveSummaryComponent] =
      await this.generateCoreSynthesisComponents(projectData, tasksData);

    // Step 2: Calculate benchmark scores (depends on task data, can run after parallel calls)
    const benchmarkScores =
      await this.benchmarkScoreService.calculateBenchmarkScores(
        projectData,
        tasksData
      );

    // Step 3: Generate next steps (depends on benchmark scores)
    const nextStepsComponent =
      await this.synthesisOrchestrator.generateNextStepsComponent(
        projectData,
        tasksData,
        benchmarkScores
      );

    const quality = this.evaluateSynthesisQuality(
      tasksData,
      holisticAnalysisComponent,
      executiveSummaryComponent,
      nextStepsComponent,
      benchmarkScores
    );

    return {
      holisticAnalysis: holisticAnalysisComponent.content,
      executiveSummary: executiveSummaryComponent.content,
      nextSteps: nextStepsComponent.content,
      benchmarkScores,
      components: {
        holisticAnalysis: holisticAnalysisComponent,
        executiveSummary: executiveSummaryComponent,
        nextSteps: nextStepsComponent,
      },
      quality,
    };
  }

  private evaluateSynthesisQuality(
    tasksData: TaskData[],
    holisticAnalysis: SynthesisComponentResult<unknown>,
    executiveSummary: SynthesisComponentResult<string>,
    nextSteps: SynthesisComponentResult<string>,
    benchmarkScores: SynthesisResults['benchmarkScores']
  ): SynthesisQualityResult {
    const findings: string[] = [];
    const components = [holisticAnalysis, executiveSummary, nextSteps];
    const fallbackComponents = components.filter(
      component => component.status !== 'success'
    );

    fallbackComponents.forEach(component => {
      findings.push(
        component.degraded_reason ??
          `${component.error_code ?? 'SYNTHESIS_COMPONENT_FAILED'} in synthesis component`
      );
    });

    const lowSignalComponents = components.filter(
      component => component.status === 'success' && component.quality_score < 1
    );
    lowSignalComponents.forEach(component => {
      findings.push(
        `Synthesis component produced a low-signal result (quality score ${component.quality_score}).`
      );
    });

    const severelyCompactedComponents = components.filter(
      component => component.input?.severe_truncation
    );
    severelyCompactedComponents.forEach(component => {
      findings.push(
        `Synthesis input required severe compaction (${Math.round((component.input?.truncation_ratio ?? 1) * 100)}% retained; ${component.input?.compacted_token_estimate ?? 'unknown'} estimated tokens after compaction).`
      );
    });

    const evidenceBackedTasks = tasksData.filter(task => {
      const result = task.resultData ?? {};
      return Array.isArray(result.claims) || Array.isArray(result.sources);
    });
    if (evidenceBackedTasks.length > 0) {
      const tasksWithClaims = evidenceBackedTasks.filter(
        task =>
          Array.isArray(task.resultData.claims) &&
          task.resultData.claims.length > 0
      );
      if (tasksWithClaims.length < evidenceBackedTasks.length) {
        findings.push('Some evidence-backed tasks are missing claim mappings.');
      }
    }

    const benchmarkValues = Object.values(benchmarkScores.scores);
    if (benchmarkValues.some(score => typeof score !== 'number' || score < 0)) {
      findings.push('Benchmark scores are missing or invalid.');
    }
    if (benchmarkScores.metadata?.source === 'fallback') {
      findings.push(
        benchmarkScores.metadata.degraded_reason
          ? `Benchmark scores used fallback values: ${benchmarkScores.metadata.degraded_reason}`
          : 'Benchmark scores used fallback values.'
      );
    }
    if (benchmarkScores.metadata?.input?.severe_truncation) {
      findings.push(
        `Benchmark scoring input required severe compaction (${Math.round(benchmarkScores.metadata.input.truncation_ratio * 100)}% retained; ${benchmarkScores.metadata.input.compacted_token_estimate} estimated tokens after compaction).`
      );
    }

    const status = findings.length === 0 ? 'passed' : 'degraded';
    return {
      status,
      score: status === 'passed' ? 1 : Math.max(0.5, 1 - findings.length * 0.2),
      findings,
      pdfAllowed: true,
    };
  }

  private async generateCoreSynthesisComponents(
    projectData: ResearchProjectData,
    tasksData: TaskData[]
  ): Promise<
    [
      SynthesisComponentResult<HolisticAnalysisResult>,
      SynthesisComponentResult<string>,
    ]
  > {
    if (this.runSynthesisComponentsInParallel) {
      this.logger.log(
        'Starting parallel execution: holistic analysis and executive summary'
      );
      return Promise.all([
        this.synthesisOrchestrator.performHolisticAnalysisComponent(
          projectData,
          tasksData
        ),
        this.synthesisOrchestrator.generateExecutiveSummaryComponent(
          projectData,
          tasksData
        ),
      ]);
    }

    this.logger.log(
      'Starting sequential synthesis: holistic analysis then executive summary'
    );
    const holisticAnalysisComponent =
      await this.synthesisOrchestrator.performHolisticAnalysisComponent(
        projectData,
        tasksData
      );
    const executiveSummaryComponent =
      await this.synthesisOrchestrator.generateExecutiveSummaryComponent(
        projectData,
        tasksData
      );
    return [holisticAnalysisComponent, executiveSummaryComponent];
  }
}
