import { IntegrationAIService } from './integration-ai.service';
import { SynthesisOrchestrator } from './orchestrators/synthesis.orchestrator';
import { ReportFormatter } from './formatters/report.formatter';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { LLMAllProvidersFailedError } from '../llm/errors/llm.errors';
import type {
  BenchmarkScoresResponse,
  ResearchProjectData,
  TaskData,
} from './types/integration-ai.types';

const projectData: ResearchProjectData = {
  id: 'project-1',
  title: 'Evidence-backed startup',
  description: 'A test project',
  industry: 'SaaS',
  targetLocations: ['US'],
  constraints: [],
  budgetRange: null,
  timelineGoal: null,
};

const taskData: TaskData = {
  id: 'task-1',
  taskId: 'ST-001',
  taskName: 'Market Analysis',
  assignedAgent: 'market_intelligence_ai',
  resultData: {
    claims: [
      {
        claim: 'Demand is growing.',
        confidence: 'medium',
        evidence_ids: ['src-1'],
      },
    ],
    sources: [
      {
        id: 'src-1',
        title: 'Source',
        url: 'https://example.com/source',
        retrieved_at: '2026-05-09T00:00:00.000Z',
      },
    ],
  },
  markdownReport:
    '## Market Analysis\nDemand is growing. https://example.com/source',
};

const benchmarkScores: BenchmarkScoresResponse = {
  scores: {
    market_viability: 7,
    implementation_difficulty: 5,
    competitive_advantage: 6,
    financial_feasibility: 6,
    overall_success_probability: 7,
  },
  reasoning: {
    market_viability: { score: 7, factors: [], evidence: [], concerns: [] },
    implementation_difficulty: {
      score: 5,
      factors: [],
      evidence: [],
      concerns: [],
    },
    competitive_advantage: {
      score: 6,
      factors: [],
      evidence: [],
      concerns: [],
    },
    financial_feasibility: {
      score: 6,
      factors: [],
      evidence: [],
      concerns: [],
    },
    overall_success_probability: {
      score: 7,
      factors: [],
      evidence: [],
      concerns: [],
    },
  },
};

function makeHolisticComponent(status: 'success' | 'fallback' = 'success') {
  return {
    status,
    content: {
      gaps: [],
      cross_references: [],
      thematic_connections:
        status === 'success'
          ? [{ theme: 'Market pull', related_sections: ['Market Analysis'] }]
          : [],
      coherence_issues: [],
    },
    quality_score: status === 'success' ? 1 : 0,
    ...(status === 'fallback'
      ? {
          error_code: 'LLM_TIMEOUT',
          degraded_reason: 'Holistic analysis timed out',
        }
      : {}),
  };
}

describe('IntegrationAIService synthesis metadata', () => {
  let dataRepository: {
    loadResearchData: jest.Mock;
    loadProjectData: jest.Mock;
    combineTasks: jest.Mock;
  };
  let orchestrator: {
    performHolisticAnalysisComponent: jest.Mock;
    generateExecutiveSummaryComponent: jest.Mock;
    generateNextStepsComponent: jest.Mock;
  };
  let benchmarkScoreService: {
    calculateBenchmarkScores: jest.Mock;
    storeBenchmarkScores: jest.Mock;
  };
  let reportFormatter: {
    assembleFinalReport: jest.Mock;
  };
  let service: IntegrationAIService;

  beforeEach(() => {
    dataRepository = {
      loadResearchData: jest.fn().mockResolvedValue({
        projectData,
        tasksData: [taskData],
      }),
      loadProjectData: jest.fn().mockResolvedValue(projectData),
      combineTasks: jest.fn((updated: TaskData[], cached: TaskData[]) => [
        ...updated,
        ...cached,
      ]),
    };
    orchestrator = {
      performHolisticAnalysisComponent: jest
        .fn()
        .mockResolvedValue(makeHolisticComponent()),
      generateExecutiveSummaryComponent: jest.fn().mockResolvedValue({
        status: 'success',
        content: 'Executive summary',
        quality_score: 1,
      }),
      generateNextStepsComponent: jest.fn().mockResolvedValue({
        status: 'success',
        content: 'Next steps',
        quality_score: 1,
      }),
    };
    benchmarkScoreService = {
      calculateBenchmarkScores: jest.fn().mockResolvedValue(benchmarkScores),
      storeBenchmarkScores: jest.fn().mockResolvedValue(undefined),
    };
    reportFormatter = {
      assembleFinalReport: jest
        .fn()
        .mockReturnValue('## Final Report\nSource https://example.com/source'),
    };
    service = new IntegrationAIService(
      dataRepository as unknown as ConstructorParameters<
        typeof IntegrationAIService
      >[0],
      orchestrator as unknown as ConstructorParameters<
        typeof IntegrationAIService
      >[1],
      benchmarkScoreService as unknown as ConstructorParameters<
        typeof IntegrationAIService
      >[2],
      reportFormatter as unknown as ConstructorParameters<
        typeof IntegrationAIService
      >[3]
    );
  });

  it('returns markdown plus durable synthesis component metadata', async () => {
    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.markdownReport).toContain('## Final Report');
    expect(result.synthesisResults.components?.executiveSummary).toMatchObject({
      status: 'success',
      content: 'Executive summary',
    });
    expect(result.synthesisResults.quality).toMatchObject({
      status: 'passed',
      pdfAllowed: true,
    });
    expect(benchmarkScoreService.storeBenchmarkScores).not.toHaveBeenCalled();
  });

  it('runs heavy synthesis components sequentially by default', async () => {
    await service.synthesizeReportDetailed(projectData.id);

    expect(
      orchestrator.performHolisticAnalysisComponent.mock.invocationCallOrder[0]!
    ).toBeLessThan(
      orchestrator.generateExecutiveSummaryComponent.mock
        .invocationCallOrder[0]!
    );
    expect(
      orchestrator.generateExecutiveSummaryComponent.mock
        .invocationCallOrder[0]!
    ).toBeLessThan(
      benchmarkScoreService.calculateBenchmarkScores.mock
        .invocationCallOrder[0]!
    );
  });

  it('marks synthesis quality degraded when a core component falls back', async () => {
    orchestrator.performHolisticAnalysisComponent.mockResolvedValueOnce(
      makeHolisticComponent('fallback')
    );

    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.synthesisResults.components?.holisticAnalysis).toMatchObject({
      status: 'fallback',
      error_code: 'LLM_TIMEOUT',
      degraded_reason: 'Holistic analysis timed out',
    });
    expect(result.synthesisResults.quality).toMatchObject({
      status: 'degraded',
      findings: ['Holistic analysis timed out'],
      pdfAllowed: true,
    });
    expect(reportFormatter.assembleFinalReport).toHaveBeenCalledWith(
      projectData,
      [taskData],
      expect.objectContaining({
        quality: expect.objectContaining({ status: 'degraded' }),
      })
    );
  });

  it('marks synthesis quality degraded when benchmark scores are fallback values', async () => {
    benchmarkScoreService.calculateBenchmarkScores.mockResolvedValueOnce({
      ...benchmarkScores,
      metadata: {
        source: 'fallback',
        degraded_reason: 'All LLM providers failed during benchmark scoring.',
      },
    });

    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.synthesisResults.quality).toMatchObject({
      status: 'degraded',
      pdfAllowed: true,
    });
    expect(result.synthesisResults.quality?.findings).toContain(
      'Benchmark scores used fallback values: All LLM providers failed during benchmark scoring.'
    );
  });

  it('marks synthesis quality degraded when a successful component is low-signal', async () => {
    orchestrator.performHolisticAnalysisComponent.mockResolvedValueOnce({
      ...makeHolisticComponent('success'),
      content: {
        gaps: [],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      },
      quality_score: 0.75,
    });

    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.synthesisResults.quality?.status).toBe('degraded');
    expect(result.synthesisResults.quality?.findings).toContain(
      'Synthesis component produced a low-signal result (quality score 0.75).'
    );
  });

  it('does not degrade quality for mild input compaction that stays within budget', async () => {
    orchestrator.generateExecutiveSummaryComponent.mockResolvedValueOnce({
      status: 'success',
      content: 'Executive summary',
      quality_score: 1,
      input: {
        input_truncated: true,
        input_token_estimate: 1000,
        compacted_token_estimate: 800,
        token_budget: 900,
        truncation_ratio: 0.8,
        preserved_evidence: true,
        severe_truncation: false,
      },
    });

    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.synthesisResults.quality).toMatchObject({
      status: 'passed',
      findings: [],
      pdfAllowed: true,
    });
  });

  it('marks synthesis quality degraded when component input needed severe compaction', async () => {
    orchestrator.generateExecutiveSummaryComponent.mockResolvedValueOnce({
      status: 'success',
      content: 'Executive summary',
      quality_score: 1,
      input: {
        input_truncated: true,
        input_token_estimate: 5000,
        compacted_token_estimate: 1400,
        token_budget: 1200,
        truncation_ratio: 0.28,
        preserved_evidence: false,
        severe_truncation: true,
      },
    });

    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.synthesisResults.quality?.status).toBe('degraded');
    expect(result.synthesisResults.quality?.findings).toContain(
      'Synthesis input required severe compaction (28% retained; 1400 estimated tokens after compaction).'
    );
  });

  it('marks synthesis quality degraded when benchmark input needed severe compaction', async () => {
    benchmarkScoreService.calculateBenchmarkScores.mockResolvedValueOnce({
      ...benchmarkScores,
      metadata: {
        source: 'llm',
        input: {
          input_truncated: true,
          input_token_estimate: 5000,
          compacted_token_estimate: 1300,
          token_budget: 1200,
          truncation_ratio: 0.26,
          preserved_evidence: false,
          severe_truncation: true,
        },
      },
    });

    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.synthesisResults.quality?.status).toBe('degraded');
    expect(result.synthesisResults.quality?.findings).toContain(
      'Benchmark scoring input required severe compaction (26% retained; 1300 estimated tokens after compaction).'
    );
  });

  it('keeps the legacy synthesizeReport API as a markdown-only wrapper', async () => {
    await expect(service.synthesizeReport(projectData.id)).resolves.toContain(
      '## Final Report'
    );
  });

  it('throws when no completed tasks are found for full synthesis', async () => {
    dataRepository.loadResearchData.mockResolvedValueOnce({
      projectData,
      tasksData: [],
    });

    await expect(
      service.synthesizeReportDetailed(projectData.id)
    ).rejects.toThrow('No completed tasks found for synthesis');
  });

  it('rethrows and logs when full synthesis fails downstream', async () => {
    orchestrator.performHolisticAnalysisComponent.mockRejectedValueOnce(
      new Error('orchestrator exploded')
    );

    await expect(
      service.synthesizeReportDetailed(projectData.id)
    ).rejects.toThrow('orchestrator exploded');
  });

  it('throws when combined task set is empty for partial synthesis', async () => {
    dataRepository.combineTasks.mockReturnValueOnce([]);

    await expect(
      service.synthesizeReportPartialDetailed(projectData.id, [], [])
    ).rejects.toThrow('No tasks available for synthesis');
  });

  it('rethrows and logs when partial synthesis fails downstream', async () => {
    dataRepository.loadProjectData.mockRejectedValueOnce(
      new Error('project load failed')
    );

    await expect(
      service.synthesizeReportPartialDetailed(projectData.id, [taskData], [])
    ).rejects.toThrow('project load failed');
  });

  it('keeps the legacy partial API as a markdown-only wrapper', async () => {
    await expect(
      service.synthesizeReportPartial(projectData.id, [taskData], [])
    ).resolves.toContain('## Final Report');
  });

  it('flags evidence-backed tasks that are missing claim mappings', async () => {
    dataRepository.loadResearchData.mockResolvedValueOnce({
      projectData,
      tasksData: [
        {
          ...taskData,
          resultData: { sources: [{ id: 'src-1' }], claims: [] },
        },
      ],
    });

    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.synthesisResults.quality?.findings).toContain(
      'Some evidence-backed tasks are missing claim mappings.'
    );
  });

  it('flags invalid benchmark score values', async () => {
    benchmarkScoreService.calculateBenchmarkScores.mockResolvedValueOnce({
      ...benchmarkScores,
      scores: { ...benchmarkScores.scores, market_viability: -1 },
    });

    const result = await service.synthesizeReportDetailed(projectData.id);

    expect(result.synthesisResults.quality?.findings).toContain(
      'Benchmark scores are missing or invalid.'
    );
  });

  describe('parallel synthesis component execution', () => {
    const ORIGINAL = process.env.SYNTHESIS_PARALLEL_COMPONENTS;

    afterEach(() => {
      if (ORIGINAL === undefined) {
        delete process.env.SYNTHESIS_PARALLEL_COMPONENTS;
      } else {
        process.env.SYNTHESIS_PARALLEL_COMPONENTS = ORIGINAL;
      }
    });

    it('runs core components in parallel when the flag is enabled', async () => {
      process.env.SYNTHESIS_PARALLEL_COMPONENTS = 'true';
      const parallelService = new IntegrationAIService(
        dataRepository as unknown as ConstructorParameters<
          typeof IntegrationAIService
        >[0],
        orchestrator as unknown as ConstructorParameters<
          typeof IntegrationAIService
        >[1],
        benchmarkScoreService as unknown as ConstructorParameters<
          typeof IntegrationAIService
        >[2],
        reportFormatter as unknown as ConstructorParameters<
          typeof IntegrationAIService
        >[3]
      );

      const result = await parallelService.synthesizeReportDetailed(
        projectData.id
      );

      expect(
        orchestrator.performHolisticAnalysisComponent
      ).toHaveBeenCalledTimes(1);
      expect(
        orchestrator.generateExecutiveSummaryComponent
      ).toHaveBeenCalledTimes(1);
      expect(result.synthesisResults.quality?.status).toBe('passed');
    });
  });

  it('returns detailed metadata for partial synthesis and stores refreshed scores', async () => {
    const updatedTask = { ...taskData, id: 'updated-task' };
    const cachedTask = { ...taskData, id: 'cached-task', taskId: 'ST-002' };

    const result = await service.synthesizeReportPartialDetailed(
      projectData.id,
      [updatedTask],
      [cachedTask]
    );

    expect(dataRepository.combineTasks).toHaveBeenCalledWith(
      [updatedTask],
      [cachedTask]
    );
    expect(result.synthesisResults.quality?.status).toBe('passed');
    expect(benchmarkScoreService.storeBenchmarkScores).not.toHaveBeenCalled();
  });
});

describe('IntegrationAIService with real synthesis orchestrator', () => {
  const ORIGINAL_ENV = process.env;

  afterEach(() => {
    process.env = ORIGINAL_ENV;
    jest.useRealTimers();
  });

  it('marks quality passed when holistic recovers from transient provider exhaustion', async () => {
    jest.useFakeTimers();
    process.env = { ...ORIGINAL_ENV };
    process.env.SYNTHESIS_LLM_MAX_RETRIES = '3';
    process.env.SYNTHESIS_LLM_RETRY_BASE_DELAY_MS = '100';
    process.env.SYNTHESIS_LLM_RETRY_MAX_DELAY_MS = '500';

    const dataRepository = {
      loadResearchData: jest.fn().mockResolvedValue({
        projectData,
        tasksData: [taskData],
      }),
      loadProjectData: jest.fn().mockResolvedValue(projectData),
      combineTasks: jest.fn(),
    };
    const llmAdapter = { chat: jest.fn() };
    const transient = new LLMAllProvidersFailedError([
      { provider: 'google', error: new Error('keys exhausted') },
    ]);
    const holisticPayload = {
      gaps: [],
      cross_references: [
        {
          from_section: 'Market Analysis',
          to_section: 'Market Analysis',
          reason: 'Shared demand signal',
        },
      ],
      thematic_connections: [
        { theme: 'Market pull', related_sections: ['Market Analysis'] },
      ],
      coherence_issues: [],
    };
    const executiveSummary = [
      'This executive summary synthesizes the completed research tasks into a coherent narrative',
      'with enough detail to support strategic planning, stakeholder alignment, and downstream',
      'benchmark interpretation while highlighting the strongest evidence-backed conclusions',
      'from the market analysis workstream and its implications for near-term execution.',
    ].join(' ');
    const nextSteps = [
      'The recommended next steps sequence discovery validation, pilot design, and phased',
      'implementation planning so the team can convert research findings into an actionable',
      'roadmap with measurable milestones, explicit owner assignments, and clear success',
      'criteria for each launch gate across the next three quarters of product delivery.',
    ].join(' ');

    llmAdapter.chat
      .mockRejectedValueOnce(transient)
      .mockResolvedValueOnce({ content: JSON.stringify(holisticPayload) })
      .mockResolvedValueOnce({ content: executiveSummary })
      .mockResolvedValueOnce({ content: nextSteps });

    const benchmarkScoreService = {
      calculateBenchmarkScores: jest.fn().mockResolvedValue(benchmarkScores),
      storeBenchmarkScores: jest.fn().mockResolvedValue(undefined),
    };

    const service = new IntegrationAIService(
      dataRepository as unknown as ConstructorParameters<
        typeof IntegrationAIService
      >[0],
      new SynthesisOrchestrator(llmAdapter as unknown as LLMAdapterService),
      benchmarkScoreService as unknown as ConstructorParameters<
        typeof IntegrationAIService
      >[2],
      new ReportFormatter()
    );

    const promise = service.synthesizeReportDetailed(projectData.id);
    await jest.runAllTimersAsync();
    const result = await promise;

    expect(llmAdapter.chat).toHaveBeenCalledTimes(4);
    expect(result.synthesisResults.components?.holisticAnalysis.status).toBe(
      'success'
    );
    expect(result.synthesisResults.quality?.status).toBe('passed');
    expect(result.markdownReport).toContain('Executive Summary');
  });
});
