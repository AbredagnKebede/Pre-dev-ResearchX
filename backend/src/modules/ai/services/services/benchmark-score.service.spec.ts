import { BenchmarkScoreService } from './benchmark-score.service';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import {
  LLMAllProvidersFailedError,
  LLMProviderValidationError,
  LLMTimeoutError,
} from '../../llm/errors/llm.errors';
import { BenchmarkScoresResponse } from '../types/integration-ai.types';

describe('BenchmarkScoreService', () => {
  const ORIGINAL_ENV = process.env;
  let service: BenchmarkScoreService;
  let prisma: {
    benchmarkScore: {
      upsert: jest.Mock;
      create: jest.Mock;
      findFirst: jest.Mock;
    };
  };
  let llmAdapter: { chat: jest.Mock };

  const PROJECT_ID = 'c3d4e5f6-a1b2-7890-abcd-ef1234567890';
  const REPORT_VERSION_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const REFINEMENT_REPORT_VERSION_ID = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';

  const mockBenchmarkScores: BenchmarkScoresResponse = {
    scores: {
      market_viability: 82,
      implementation_difficulty: 65,
      competitive_advantage: 71,
      financial_feasibility: 78,
      overall_success_probability: 74,
    },
    reasoning: {
      market_viability: {
        score: 82,
        factors: ['Growing EV market'],
        evidence: ['Market reports show 30% YoY growth'],
        concerns: ['Regulatory uncertainty'],
      },
      implementation_difficulty: {
        score: 65,
        factors: ['Complex infrastructure'],
        evidence: ['Similar projects took 18+ months'],
        concerns: ['Supply chain constraints'],
      },
      competitive_advantage: {
        score: 71,
        factors: ['First mover in region'],
        evidence: ['No competitors within 50km'],
        concerns: ['Low barrier to entry'],
      },
      financial_feasibility: {
        score: 78,
        factors: ['Strong ROI projections'],
        evidence: ['Break-even at 24 months'],
        concerns: ['High initial capex'],
      },
      overall_success_probability: {
        score: 74,
        factors: ['Favorable market conditions'],
        evidence: ['Government subsidies available'],
        concerns: ['Execution risk'],
      },
    },
  };

  beforeEach(() => {
    jest.useRealTimers();
    process.env = { ...ORIGINAL_ENV };
    delete process.env.SYNTHESIS_LLM_MAX_RETRIES;
    delete process.env.SYNTHESIS_LLM_RETRY_BASE_DELAY_MS;
    delete process.env.SYNTHESIS_LLM_RETRY_MAX_DELAY_MS;
    prisma = {
      benchmarkScore: {
        upsert: jest.fn().mockResolvedValue(undefined),
        create: jest.fn().mockResolvedValue(undefined),
        findFirst: jest.fn().mockResolvedValue(undefined),
      },
    };
    llmAdapter = { chat: jest.fn() };
    service = new BenchmarkScoreService(
      prisma as unknown as PrismaService,
      llmAdapter as unknown as LLMAdapterService
    );
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  const applyFastRetryEnv = () => {
    process.env.SYNTHESIS_LLM_MAX_RETRIES = '3';
    process.env.SYNTHESIS_LLM_RETRY_BASE_DELAY_MS = '100';
    process.env.SYNTHESIS_LLM_RETRY_MAX_DELAY_MS = '500';
  };

  describe('calculateBenchmarkScores - budget context', () => {
    it('passes research_project_id to the benchmark LLM call', async () => {
      llmAdapter.chat.mockResolvedValueOnce({
        content: JSON.stringify(mockBenchmarkScores),
      });

      await service.calculateBenchmarkScores(
        {
          id: PROJECT_ID,
          title: 'EV charging network',
          description: 'Build a charging network',
          industry: 'Energy',
          targetLocations: [],
          constraints: [],
          budgetRange: null,
          timelineGoal: null,
        },
        [
          {
            id: 'task-1',
            taskId: 'ST-001',
            taskName: 'Market Analysis',
            assignedAgent: 'market_intelligence_ai',
            resultData: {},
            markdownReport: '## Market Analysis',
          },
        ]
      );

      expect(llmAdapter.chat).toHaveBeenCalledWith(
        expect.objectContaining({ research_project_id: PROJECT_ID })
      );
    });

    it('normalizes incomplete score reasoning instead of failing synthesis', async () => {
      llmAdapter.chat.mockResolvedValueOnce({
        content: JSON.stringify({
          scores: {
            market_viability: 8,
          },
          reasoning: {},
        }),
      });

      const result = await service.calculateBenchmarkScores(
        {
          id: PROJECT_ID,
          title: 'EV charging network',
          description: 'Build a charging network',
          industry: 'Energy',
          targetLocations: [],
          constraints: [],
          budgetRange: null,
          timelineGoal: null,
        },
        []
      );

      expect(result.scores.market_viability).toBe(8);
      expect(result.scores.implementation_difficulty).toBe(5);
      expect(result.reasoning.market_viability.factors).toEqual([
        'Reasoning data unavailable',
      ]);
    });

    it('retries malformed JSON with a correction prompt before accepting a valid response', async () => {
      jest
        .spyOn(
          service as unknown as { delay: (ms: number) => Promise<void> },
          'delay'
        )
        .mockResolvedValue(undefined);
      llmAdapter.chat
        .mockResolvedValueOnce({ content: 'not-json' })
        .mockResolvedValueOnce({
          content: JSON.stringify(mockBenchmarkScores),
        });

      await service.calculateBenchmarkScores(
        {
          id: PROJECT_ID,
          title: 'EV charging network',
          description: 'Build a charging network',
          industry: 'Energy',
          targetLocations: [],
          constraints: [],
          budgetRange: null,
          timelineGoal: null,
        },
        []
      );

      expect(llmAdapter.chat).toHaveBeenCalledTimes(2);
      const retryMessages = llmAdapter.chat.mock.calls[1][0].messages;
      expect(retryMessages[retryMessages.length - 1].content).toContain(
        'The previous response you generated for benchmark scores was not valid JSON'
      );
    });

    it('retries recoverable provider failures before returning LLM scores', async () => {
      jest.useFakeTimers();
      applyFastRetryEnv();
      const timeout = new LLMTimeoutError('google', 30000);
      const validBenchmarkPayload = {
        scores: {
          market_viability: 8,
          implementation_difficulty: 6,
          competitive_advantage: 7,
          financial_feasibility: 7,
          overall_success_probability: 7,
        },
        reasoning: mockBenchmarkScores.reasoning,
      };
      llmAdapter.chat.mockRejectedValueOnce(timeout).mockResolvedValueOnce({
        content: JSON.stringify(validBenchmarkPayload),
      });

      const promise = service.calculateBenchmarkScores(
        {
          id: PROJECT_ID,
          title: 'EV charging network',
          description: 'Build a charging network',
          industry: 'Energy',
          targetLocations: [],
          constraints: [],
          budgetRange: null,
          timelineGoal: null,
        },
        []
      );
      await jest.runAllTimersAsync();
      const result = await promise;

      expect(llmAdapter.chat).toHaveBeenCalledTimes(2);
      expect(result.scores.overall_success_probability).toBe(7);
      expect(result.metadata?.source).toBe('llm');
    });

    it('returns fallback scores when recoverable provider failures exhaust retries', async () => {
      jest.useFakeTimers();
      applyFastRetryEnv();
      llmAdapter.chat.mockRejectedValue(
        new LLMAllProvidersFailedError([
          { provider: 'google', error: new Error('busy') },
        ])
      );

      const promise = service.calculateBenchmarkScores(
        {
          id: PROJECT_ID,
          title: 'EV charging network',
          description: 'Build a charging network',
          industry: 'Energy',
          targetLocations: [],
          constraints: [],
          budgetRange: null,
          timelineGoal: null,
        },
        []
      );
      await jest.runAllTimersAsync();
      const result = await promise;

      expect(llmAdapter.chat).toHaveBeenCalledTimes(3);
      expect(result.scores.overall_success_probability).toBe(5);
      expect(result.metadata).toMatchObject({
        source: 'fallback',
      });
      expect(result.reasoning.market_viability.concerns).toEqual([
        'Scores are fallback values and may not reflect actual analysis',
      ]);
    });

    it('returns fallback scores for recoverable provider failure messages after retries', async () => {
      jest.useFakeTimers();
      applyFastRetryEnv();
      llmAdapter.chat.mockRejectedValue(new Error('all LLM providers failed'));

      const promise = service.calculateBenchmarkScores(
        {
          id: PROJECT_ID,
          title: 'EV charging network',
          description: 'Build a charging network',
          industry: 'Energy',
          targetLocations: [],
          constraints: [],
          budgetRange: null,
          timelineGoal: null,
        },
        []
      );
      await jest.runAllTimersAsync();
      const result = await promise;

      expect(llmAdapter.chat).toHaveBeenCalledTimes(3);
      expect(result.scores.market_viability).toBe(5);
      expect(result.metadata?.source).toBe('fallback');
    });

    it('throws for permanent validation failures without retrying', async () => {
      llmAdapter.chat.mockRejectedValueOnce(
        new LLMProviderValidationError('google', 'denied', 403)
      );

      await expect(
        service.calculateBenchmarkScores(
          {
            id: PROJECT_ID,
            title: 'EV charging network',
            description: 'Build a charging network',
            industry: 'Energy',
            targetLocations: [],
            constraints: [],
            budgetRange: null,
            timelineGoal: null,
          },
          []
        )
      ).rejects.toThrow('Failed to calculate benchmark scores');

      expect(llmAdapter.chat).toHaveBeenCalledTimes(1);
    });

    it('compacts benchmark prompt input while preserving source notes', async () => {
      llmAdapter.chat.mockResolvedValueOnce({
        content: JSON.stringify(mockBenchmarkScores),
      });
      (
        service as unknown as { BENCHMARK_MAX_INPUT_TOKENS: number }
      ).BENCHMARK_MAX_INPUT_TOKENS = 80;

      const result = await service.calculateBenchmarkScores(
        {
          id: PROJECT_ID,
          title: 'EV charging network',
          description: 'Build a charging network',
          industry: 'Energy',
          targetLocations: [],
          constraints: [],
          budgetRange: null,
          timelineGoal: null,
        },
        [
          {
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
            markdownReport: [
              '## Market Analysis',
              ...Array.from(
                { length: 120 },
                (_, index) => `Generic filler paragraph ${index}.`
              ),
              'Recommendation: prioritize evidence-backed launch sequencing.',
            ].join('\n'),
          },
        ]
      );

      const prompt = llmAdapter.chat.mock.calls[0][0].messages[1].content;
      expect(result.metadata?.source).toBe('llm');
      expect(result.metadata?.input?.input_truncated).toBe(true);
      expect(prompt).toContain('section compacted for synthesis');
      expect(prompt).toContain('Recommendation: prioritize evidence-backed');
      expect(prompt).toContain('https://example.com/source');
    });

    it('throws for non-recoverable benchmark calculation failures', async () => {
      llmAdapter.chat.mockRejectedValueOnce(new Error('bad request'));

      await expect(
        service.calculateBenchmarkScores(
          {
            id: PROJECT_ID,
            title: 'EV charging network',
            description: 'Build a charging network',
            industry: 'Energy',
            targetLocations: [],
            constraints: [],
            budgetRange: null,
            timelineGoal: null,
          },
          []
        )
      ).rejects.toThrow('Failed to calculate benchmark scores: bad request');
    });

    it('throws for non-error benchmark calculation failures', async () => {
      llmAdapter.chat.mockRejectedValueOnce('string failure');

      await expect(
        service.calculateBenchmarkScores(
          {
            id: PROJECT_ID,
            title: 'EV charging network',
            description: 'Build a charging network',
            industry: 'Energy',
            targetLocations: [],
            constraints: [],
            budgetRange: null,
            timelineGoal: null,
          },
          []
        )
      ).rejects.toThrow('Failed to calculate benchmark scores: string failure');
    });

    it('throws after repeated structurally invalid benchmark responses', async () => {
      jest
        .spyOn(
          service as unknown as { delay: (ms: number) => Promise<void> },
          'delay'
        )
        .mockResolvedValue(undefined);
      llmAdapter.chat.mockResolvedValue({
        content: JSON.stringify({
          scores: {
            market_viability: 8,
          },
        }),
      });

      await expect(
        service.calculateBenchmarkScores(
          {
            id: PROJECT_ID,
            title: 'EV charging network',
            description: 'Build a charging network',
            industry: 'Energy',
            targetLocations: [],
            constraints: [],
            budgetRange: null,
            timelineGoal: null,
          },
          []
        )
      ).rejects.toThrow('Failed to calculate benchmark scores');
      expect(llmAdapter.chat).toHaveBeenCalledTimes(3);
    });

    it('rejects out-of-range scores via the defensive range guard', () => {
      // validateBenchmarkScores is a defensive guard: the public path never
      // feeds it out-of-range values (validateAndNormalizeBenchmarkScores
      // clamps first), so it is exercised directly here.
      const guarded = service as unknown as {
        validateBenchmarkScores: (scores: typeof mockBenchmarkScores) => void;
      };

      expect(() =>
        guarded.validateBenchmarkScores({
          ...mockBenchmarkScores,
          scores: { ...mockBenchmarkScores.scores, market_viability: 99 },
        })
      ).toThrow('Invalid benchmark score: 99');
    });

    it('resolves the real delay helper without a fake timer', async () => {
      const delayed = service as unknown as {
        delay: (ms: number) => Promise<void>;
      };

      await expect(delayed.delay(1)).resolves.toBeUndefined();
    });
  });

  // ─── storeBenchmarkScores — Upsert Behavior ──────────────────────
  describe('storeBenchmarkScores - upsert behavior', () => {
    it('calls prisma.benchmarkScore.upsert (NOT create)', async () => {
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REPORT_VERSION_ID,
        mockBenchmarkScores
      );

      expect(prisma.benchmarkScore.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.benchmarkScore.create).not.toHaveBeenCalled();
    });

    it('passes researchProjectId in where clause', async () => {
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REPORT_VERSION_ID,
        mockBenchmarkScores
      );

      const upsertArg = prisma.benchmarkScore.upsert.mock.calls[0][0];
      expect(upsertArg.where).toEqual({ reportVersionId: REPORT_VERSION_ID });
    });

    it('maps snake_case score fields to camelCase DB fields', async () => {
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REPORT_VERSION_ID,
        mockBenchmarkScores
      );

      const upsertArg = prisma.benchmarkScore.upsert.mock.calls[0][0];
      const { create, update } = upsertArg;

      expect(create.marketViability).toBe(82);
      expect(create.implementationDifficulty).toBe(65);
      expect(create.competitiveAdvantage).toBe(71);
      expect(create.financialFeasibility).toBe(78);
      expect(create.overallSuccessProbability).toBe(74);

      expect(update.marketViability).toBe(82);
      expect(update.implementationDifficulty).toBe(65);
      expect(update.competitiveAdvantage).toBe(71);
      expect(update.financialFeasibility).toBe(78);
      expect(update.overallSuccessProbability).toBe(74);
    });

    it('create includes researchProjectId + scoreData, update includes only scoreData', async () => {
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REPORT_VERSION_ID,
        mockBenchmarkScores
      );

      const upsertArg = prisma.benchmarkScore.upsert.mock.calls[0][0];

      expect(upsertArg.create.researchProjectId).toBe(PROJECT_ID);
      expect(upsertArg.create.reportVersionId).toBe(REPORT_VERSION_ID);
      expect(upsertArg.update.researchProjectId).toBeUndefined();
      expect(upsertArg.update.reportVersionId).toBeUndefined();
    });

    it('includes serialized reasoning in both create and update', async () => {
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REPORT_VERSION_ID,
        mockBenchmarkScores
      );

      const upsertArg = prisma.benchmarkScore.upsert.mock.calls[0][0];

      expect(upsertArg.create.reasoning).toBeDefined();
      expect(upsertArg.update.reasoning).toBeDefined();
      expect(upsertArg.create.reasoning.market_viability.score).toBe(82);
    });

    it('re-throws prisma errors', async () => {
      const dbError = new Error('Unique constraint violation');
      prisma.benchmarkScore.upsert.mockRejectedValue(dbError);

      await expect(
        service.storeBenchmarkScores(
          PROJECT_ID,
          REPORT_VERSION_ID,
          mockBenchmarkScores
        )
      ).rejects.toThrow('Unique constraint violation');
    });
  });

  describe('storeBenchmarkScores - report-version idempotency', () => {
    it('second call with same reportVersionId updates the same version-scoped row', async () => {
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REPORT_VERSION_ID,
        mockBenchmarkScores
      );
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REPORT_VERSION_ID,
        mockBenchmarkScores
      );

      expect(prisma.benchmarkScore.upsert).toHaveBeenCalledTimes(2);
      expect(prisma.benchmarkScore.upsert.mock.calls[0][0].where).toEqual({
        reportVersionId: REPORT_VERSION_ID,
      });
      expect(prisma.benchmarkScore.upsert.mock.calls[1][0].where).toEqual({
        reportVersionId: REPORT_VERSION_ID,
      });
    });

    it('stores refinement scores in a separate report-version row without overwriting prior scores', async () => {
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REPORT_VERSION_ID,
        mockBenchmarkScores
      );
      await service.storeBenchmarkScores(
        PROJECT_ID,
        REFINEMENT_REPORT_VERSION_ID,
        mockBenchmarkScores
      );

      expect(prisma.benchmarkScore.upsert).toHaveBeenCalledTimes(2);
      expect(
        prisma.benchmarkScore.upsert.mock.calls.map(call => call[0].where)
      ).toEqual([
        { reportVersionId: REPORT_VERSION_ID },
        { reportVersionId: REFINEMENT_REPORT_VERSION_ID },
      ]);
    });

    it('queries the latest score by report version ordering', async () => {
      const latest = {
        id: 'score-latest',
        researchProjectId: PROJECT_ID,
        reportVersionId: REFINEMENT_REPORT_VERSION_ID,
      };
      prisma.benchmarkScore.findFirst.mockResolvedValue(latest);

      await expect(service.getLatestBenchmarkScore(PROJECT_ID)).resolves.toBe(
        latest
      );

      expect(prisma.benchmarkScore.findFirst).toHaveBeenCalledWith({
        where: { researchProjectId: PROJECT_ID },
        orderBy: [
          { reportVersion: { versionNumber: 'desc' } },
          { createdAt: 'desc' },
        ],
      });
    });
  });
});
