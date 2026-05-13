import { SynthesisOrchestrator } from './synthesis.orchestrator';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import {
  BenchmarkScoresResponse,
  ResearchProjectData,
  TaskData,
} from '../types/integration-ai.types';

describe('SynthesisOrchestrator - budget context', () => {
  let llmAdapter: { chat: jest.Mock };
  let orchestrator: SynthesisOrchestrator;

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
      implementation_difficulty: { score: 6, factors: [], evidence: [], concerns: [] },
      competitive_advantage: { score: 7, factors: [], evidence: [], concerns: [] },
      financial_feasibility: { score: 7, factors: [], evidence: [], concerns: [] },
      overall_success_probability: { score: 7, factors: [], evidence: [], concerns: [] },
    },
  };

  beforeEach(() => {
    llmAdapter = { chat: jest.fn() };
    orchestrator = new SynthesisOrchestrator(
      llmAdapter as unknown as LLMAdapterService,
    );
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
      expect.objectContaining({ research_project_id: projectData.id }),
    );
  });

  it('returns explicit fallback metadata when holistic analysis fails', async () => {
    llmAdapter.chat.mockRejectedValueOnce(new Error('Holistic provider down'));

    const result = await orchestrator.performHolisticAnalysisComponent(projectData, tasksData);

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

  it('passes research_project_id to executive summary LLM calls', async () => {
    llmAdapter.chat.mockResolvedValueOnce({ content: 'Executive summary' });

    await orchestrator.generateExecutiveSummary(projectData, tasksData);

    expect(llmAdapter.chat).toHaveBeenCalledWith(
      expect.objectContaining({ research_project_id: projectData.id }),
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
        ...Array.from({ length: 120 }, (_, index) => `Generic filler paragraph ${index}.`),
        'Recommendation: prioritize corridors with high utilization risk.',
        'Final conclusion with deployment guidance.',
      ].join('\n'),
    };
    (orchestrator as any).MAX_INPUT_TOKENS = 80;
    llmAdapter.chat.mockResolvedValueOnce({ content: 'Executive summary' });

    const result = await orchestrator.generateExecutiveSummaryComponent(projectData, [longTask]);

    const prompt = llmAdapter.chat.mock.calls[0][0].messages[1].content;
    expect(result.input?.input_truncated).toBe(true);
    expect(prompt).toContain('section compacted for synthesis');
    expect(prompt).toContain('Recommendation: prioritize corridors');
    expect(prompt).toContain('https://example.com/ev-source');
    expect(prompt).toContain('Charging demand is increasing');
  });

  it('returns explicit fallback metadata when executive summary generation fails', async () => {
    llmAdapter.chat.mockRejectedValueOnce(new Error('Summary provider down'));

    const result = await orchestrator.generateExecutiveSummaryComponent(projectData, tasksData);

    expect(result.status).toBe('fallback');
    expect(result.degraded_reason).toBe('Summary provider down');
    expect(result.content).toContain('## Executive Summary');
  });

  it('passes research_project_id to next-step LLM calls', async () => {
    llmAdapter.chat.mockResolvedValueOnce({ content: 'Next steps' });

    await orchestrator.generateNextSteps(projectData, tasksData, benchmarkScores);

    expect(llmAdapter.chat).toHaveBeenCalledWith(
      expect.objectContaining({ research_project_id: projectData.id }),
    );
  });

  it('returns explicit fallback metadata when next steps generation fails', async () => {
    llmAdapter.chat.mockRejectedValueOnce(new Error('Next steps provider down'));

    const result = await orchestrator.generateNextStepsComponent(
      projectData,
      tasksData,
      benchmarkScores,
    );

    expect(result.status).toBe('fallback');
    expect(result.degraded_reason).toBe('Next steps provider down');
    expect(result.content).toContain('## Next Steps');
  });
});
