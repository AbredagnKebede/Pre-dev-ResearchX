import { SynthesisOrchestrator } from './synthesis.orchestrator';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import {
  LLMAllProvidersFailedError,
  LLMProviderValidationError,
} from '../../llm/errors/llm.errors';
import {
  BenchmarkScoresResponse,
  ResearchProjectData,
  TaskData,
} from '../types/integration-ai.types';

describe('SynthesisOrchestrator - budget context', () => {
  let llmAdapter: { chat: jest.Mock };
  let orchestrator: SynthesisOrchestrator;
  const ORIGINAL_ENV = process.env;

  const applyFastRetryEnv = () => {
    process.env.SYNTHESIS_LLM_MAX_RETRIES = '3';
    process.env.SYNTHESIS_LLM_RETRY_BASE_DELAY_MS = '100';
    process.env.SYNTHESIS_LLM_RETRY_MAX_DELAY_MS = '500';
  };

  const projectData: ResearchProjectData = {
    id: 'project-step-9',
    title: 'EV charging network',
    description: 'Build a charging network',
    industry: 'Energy',
    targetLocations: [],
    constraints: [],
    budgetRange: null,
    timelineGoal: null,
  };

  const tasksData: TaskData[] = [
    {
      id: 'task-1',
      taskId: 'ST-001',
      taskName: 'Market Analysis',
      assignedAgent: 'market_intelligence_ai',
      resultData: {},
      markdownReport: '## Market Analysis\nEvidence-backed market notes.',
    },
  ];

  const benchmarkScores: BenchmarkScoresResponse = {
    scores: {
      market_viability: 8,
      implementation_difficulty: 6,
      competitive_advantage: 7,
      financial_feasibility: 7,
      overall_success_probability: 7,
    },
    reasoning: {
      market_viability: { score: 8, factors: [], evidence: [], concerns: [] },
      implementation_difficulty: {
        score: 6,
        factors: [],
        evidence: [],
        concerns: [],
      },
      competitive_advantage: {
        score: 7,
        factors: [],
        evidence: [],
        concerns: [],
      },
      financial_feasibility: {
        score: 7,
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

  beforeEach(() => {
    jest.useRealTimers();
    process.env = { ...ORIGINAL_ENV };
    delete process.env.SYNTHESIS_LLM_MAX_RETRIES;
    delete process.env.SYNTHESIS_LLM_RETRY_BASE_DELAY_MS;
    delete process.env.SYNTHESIS_LLM_RETRY_MAX_DELAY_MS;
    llmAdapter = { chat: jest.fn() };
    orchestrator = new SynthesisOrchestrator(
      llmAdapter as unknown as LLMAdapterService
    );
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  it('passes research_project_id to holistic analysis LLM calls', async () => {
    llmAdapter.chat.mockResolvedValueOnce({
      content: JSON.stringify({
        gaps: [],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      }),
    });

    await orchestrator.performHolisticAnalysis(projectData, tasksData);

    expect(llmAdapter.chat).toHaveBeenCalledWith(
      expect.objectContaining({ research_project_id: projectData.id })
    );
  });

  it('returns explicit fallback metadata when holistic analysis fails permanently', async () => {
    llmAdapter.chat.mockRejectedValueOnce(new Error('Holistic provider down'));

    const result = await orchestrator.performHolisticAnalysisComponent(
      projectData,
      tasksData
    );

    expect(llmAdapter.chat).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      status: 'fallback',
      error_code: 'Error',
      quality_score: 0,
      degraded_reason: 'Holistic provider down',
      content: {
        gaps: [],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      },
    });
  });

  it('retries transient holistic failures before succeeding', async () => {
    jest.useFakeTimers();
    applyFastRetryEnv();
    const transient = new LLMAllProvidersFailedError([
      { provider: 'google', error: new Error('exhausted') },
    ]);
    llmAdapter.chat.mockRejectedValueOnce(transient).mockResolvedValueOnce({
      content: JSON.stringify({
        gaps: [{ description: 'Missing competitor detail' }],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      }),
    });

    const promise = orchestrator.performHolisticAnalysisComponent(
      projectData,
      tasksData
    );
    await jest.runAllTimersAsync();
    const result = await promise;

    expect(llmAdapter.chat).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('success');
    expect(result.content.gaps).toEqual([
      { description: 'Missing competitor detail' },
    ]);
  });

  it('returns fallback when transient holistic failures exhaust retries', async () => {
    jest.useFakeTimers();
    applyFastRetryEnv();
    const transient = new LLMAllProvidersFailedError([
      { provider: 'google', error: new Error('exhausted') },
    ]);
    llmAdapter.chat.mockRejectedValue(transient);

    const promise = orchestrator.performHolisticAnalysisComponent(
      projectData,
      tasksData
    );
    await jest.runAllTimersAsync();
    const result = await promise;

    expect(llmAdapter.chat).toHaveBeenCalledTimes(3);
    expect(result.status).toBe('fallback');
    expect(result.degraded_reason).toContain('All LLM providers failed');
  });

  it('does not retry validation errors for holistic analysis', async () => {
    llmAdapter.chat.mockRejectedValueOnce(
      new LLMProviderValidationError('google', 'denied', 403)
    );

    const result = await orchestrator.performHolisticAnalysisComponent(
      projectData,
      tasksData
    );

    expect(llmAdapter.chat).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('fallback');
  });

  it('passes research_project_id to executive summary LLM calls', async () => {
    llmAdapter.chat.mockResolvedValueOnce({ content: 'Executive summary' });

    await orchestrator.generateExecutiveSummary(projectData, tasksData);

    expect(llmAdapter.chat).toHaveBeenCalledWith(
      expect.objectContaining({ research_project_id: projectData.id })
    );
  });

  it('compacts large synthesis inputs while preserving evidence context', async () => {
    const longTask: TaskData = {
      ...tasksData[0]!,
      resultData: {
        claims: [
          {
            claim: 'Charging demand is increasing in the cited market.',
            confidence: 'high',
            evidence_ids: ['src-1'],
          },
        ],
        sources: [
          {
            id: 'src-1',
            title: 'EV charging source',
            url: 'https://example.com/ev-source',
            retrieved_at: '2026-05-09T00:00:00.000Z',
          },
        ],
      },
      markdownReport: [
        '## Market Analysis',
        'Opening synthesis with the most important commercial context.',
        ...Array.from(
          { length: 120 },
          (_, index) => `Generic filler paragraph ${index}.`
        ),
        'Recommendation: prioritize corridors with high utilization risk.',
        'Final conclusion with deployment guidance.',
      ].join('\n'),
    };
    (orchestrator as unknown as { MAX_INPUT_TOKENS: number }).MAX_INPUT_TOKENS =
      80;
    llmAdapter.chat.mockResolvedValueOnce({ content: 'Executive summary' });

    const result = await orchestrator.generateExecutiveSummaryComponent(
      projectData,
      [longTask]
    );

    const prompt = llmAdapter.chat.mock.calls[0][0].messages[1].content;
    expect(result.input?.input_truncated).toBe(true);
    expect(prompt).toContain('section compacted for synthesis');
    expect(prompt).toContain('Recommendation: prioritize corridors');
    expect(prompt).toContain('https://example.com/ev-source');
    expect(prompt).toContain('Charging demand is increasing');
  });

  it('returns explicit fallback metadata when executive summary generation fails permanently', async () => {
    llmAdapter.chat.mockRejectedValueOnce(new Error('Summary provider down'));

    const result = await orchestrator.generateExecutiveSummaryComponent(
      projectData,
      tasksData
    );

    expect(llmAdapter.chat).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('fallback');
    expect(result.degraded_reason).toBe('Summary provider down');
    expect(result.content).toContain('## Executive Summary');
  });

  it('retries transient executive summary failures before succeeding', async () => {
    jest.useFakeTimers();
    applyFastRetryEnv();
    const transient = new LLMAllProvidersFailedError([
      { provider: 'google', error: new Error('busy') },
    ]);
    llmAdapter.chat
      .mockRejectedValueOnce(transient)
      .mockResolvedValueOnce({ content: 'Recovered executive summary text.' });

    const promise = orchestrator.generateExecutiveSummaryComponent(
      projectData,
      tasksData
    );
    await jest.runAllTimersAsync();
    const result = await promise;

    expect(llmAdapter.chat).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('success');
    expect(result.content).toBe('Recovered executive summary text.');
  });

  it('passes research_project_id to next-step LLM calls', async () => {
    llmAdapter.chat.mockResolvedValueOnce({ content: 'Next steps' });

    await orchestrator.generateNextSteps(
      projectData,
      tasksData,
      benchmarkScores
    );

    expect(llmAdapter.chat).toHaveBeenCalledWith(
      expect.objectContaining({ research_project_id: projectData.id })
    );
  });

  it('returns explicit fallback metadata when next steps generation fails permanently', async () => {
    llmAdapter.chat.mockRejectedValueOnce(
      new Error('Next steps provider down')
    );

    const result = await orchestrator.generateNextStepsComponent(
      projectData,
      tasksData,
      benchmarkScores
    );

    expect(llmAdapter.chat).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('fallback');
    expect(result.degraded_reason).toBe('Next steps provider down');
    expect(result.content).toContain('## Next Steps');
  });

  it('retries transient next steps failures before succeeding', async () => {
    jest.useFakeTimers();
    applyFastRetryEnv();
    const transient = new LLMAllProvidersFailedError([
      { provider: 'openrouter', error: new Error('rate limited') },
    ]);
    llmAdapter.chat
      .mockRejectedValueOnce(transient)
      .mockResolvedValueOnce({ content: 'Recovered next steps plan.' });

    const promise = orchestrator.generateNextStepsComponent(
      projectData,
      tasksData,
      benchmarkScores
    );
    await jest.runAllTimersAsync();
    const result = await promise;

    expect(llmAdapter.chat).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('success');
    expect(result.content).toBe('Recovered next steps plan.');
  });

  it('falls_back_when_holistic_response_fails_schema_validation without extra llm retries', async () => {
    llmAdapter.chat.mockResolvedValueOnce({
      content: JSON.stringify({ gaps: 'not-an-array' }),
    });

    const result = await orchestrator.performHolisticAnalysisComponent(
      projectData,
      tasksData
    );

    expect(llmAdapter.chat).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('fallback');
    expect(result.degraded_reason).toContain(
      'Failed to parse holistic analysis'
    );
  });

  it('falls_back_with_generic_code_when_error_is_not_an_error_instance', async () => {
    llmAdapter.chat.mockRejectedValueOnce('string failure');

    const result = await orchestrator.generateExecutiveSummaryComponent(
      projectData,
      tasksData
    );

    expect(result.status).toBe('fallback');
    expect(result.error_code).toBe('SYNTHESIS_COMPONENT_FAILED');
    expect(result.degraded_reason).toBe('string failure');
  });

  it('treats_empty_executive_summary_as_a_fallback_component', async () => {
    llmAdapter.chat.mockResolvedValueOnce({ content: '   ' });

    const result = await orchestrator.generateExecutiveSummaryComponent(
      projectData,
      tasksData
    );

    expect(result.status).toBe('fallback');
    expect(result.error_code).toBe('EMPTY_SYNTHESIS_COMPONENT');
    expect(result.quality_score).toBe(0);
  });

  it('treats_empty_next_steps_as_a_fallback_component', async () => {
    llmAdapter.chat.mockResolvedValueOnce({ content: '' });

    const result = await orchestrator.generateNextStepsComponent(
      projectData,
      tasksData,
      benchmarkScores
    );

    expect(result.status).toBe('fallback');
    expect(result.error_code).toBe('EMPTY_SYNTHESIS_COMPONENT');
  });

  it('scores_short_executive_summaries_as_low_signal', async () => {
    llmAdapter.chat.mockResolvedValueOnce({ content: 'Short summary here.' });

    const result = await orchestrator.generateExecutiveSummaryComponent(
      projectData,
      tasksData
    );

    expect(result.status).toBe('success');
    expect(result.quality_score).toBe(0.5);
  });

  it('warns_and_compacts_when_holistic_input_exceeds_budget', async () => {
    (orchestrator as unknown as { MAX_INPUT_TOKENS: number }).MAX_INPUT_TOKENS =
      5;
    llmAdapter.chat.mockResolvedValueOnce({
      content: JSON.stringify({
        gaps: [],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      }),
    });
    const warnSpy = jest
      .spyOn(
        (orchestrator as unknown as { logger: { warn: () => void } }).logger,
        'warn'
      )
      .mockImplementation(() => {});

    const longTasks: TaskData[] = [
      {
        ...tasksData[0]!,
        markdownReport: 'word '.repeat(500),
      },
    ];

    const result = await orchestrator.performHolisticAnalysisComponent(
      projectData,
      longTasks
    );

    expect(result.status).toBe('success');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('truncated to fit context window')
    );
  });
});
