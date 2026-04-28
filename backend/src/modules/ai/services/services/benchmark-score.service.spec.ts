import { BenchmarkScoreService } from './benchmark-score.service';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { BenchmarkScoresResponse } from '../types/integration-ai.types';

describe('BenchmarkScoreService', () => {
  let service: BenchmarkScoreService;
  let prisma: { benchmarkScore: { upsert: jest.Mock; create: jest.Mock } };
  let llmAdapter: { chat: jest.Mock };

  const PROJECT_ID = 'c3d4e5f6-a1b2-7890-abcd-ef1234567890';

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
    prisma = {
      benchmarkScore: {
        upsert: jest.fn().mockResolvedValue(undefined),
        create: jest.fn().mockResolvedValue(undefined),
      },
    };
    llmAdapter = { chat: jest.fn() };
    service = new BenchmarkScoreService(
      prisma as unknown as PrismaService,
      llmAdapter as unknown as LLMAdapterService,
    );
  });

  // ─── storeBenchmarkScores — Upsert Behavior ──────────────────────
  describe('storeBenchmarkScores - upsert behavior', () => {
    it('calls prisma.benchmarkScore.upsert (NOT create)', async () => {
      await service.storeBenchmarkScores(PROJECT_ID, mockBenchmarkScores);

      expect(prisma.benchmarkScore.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.benchmarkScore.create).not.toHaveBeenCalled();
    });

    it('passes researchProjectId in where clause', async () => {
      await service.storeBenchmarkScores(PROJECT_ID, mockBenchmarkScores);

      const upsertArg = prisma.benchmarkScore.upsert.mock.calls[0][0];
      expect(upsertArg.where).toEqual({ researchProjectId: PROJECT_ID });
    });

    it('maps snake_case score fields to camelCase DB fields', async () => {
      await service.storeBenchmarkScores(PROJECT_ID, mockBenchmarkScores);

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
      await service.storeBenchmarkScores(PROJECT_ID, mockBenchmarkScores);

      const upsertArg = prisma.benchmarkScore.upsert.mock.calls[0][0];

      expect(upsertArg.create.researchProjectId).toBe(PROJECT_ID);
      expect(upsertArg.update.researchProjectId).toBeUndefined();
    });

    it('includes serialized reasoning in both create and update', async () => {
      await service.storeBenchmarkScores(PROJECT_ID, mockBenchmarkScores);

      const upsertArg = prisma.benchmarkScore.upsert.mock.calls[0][0];

      expect(upsertArg.create.reasoning).toBeDefined();
      expect(upsertArg.update.reasoning).toBeDefined();
      expect(upsertArg.create.reasoning.market_viability.score).toBe(82);
    });

    it('re-throws prisma errors', async () => {
      const dbError = new Error('Unique constraint violation');
      prisma.benchmarkScore.upsert.mockRejectedValue(dbError);

      await expect(
        service.storeBenchmarkScores(PROJECT_ID, mockBenchmarkScores),
      ).rejects.toThrow('Unique constraint violation');
    });
  });

  // ─── storeBenchmarkScores — Idempotency ───────────────────────────
  describe('storeBenchmarkScores - idempotency', () => {
    it('second call with same projectId does not throw (upsert handles it)', async () => {
      await service.storeBenchmarkScores(PROJECT_ID, mockBenchmarkScores);
      await service.storeBenchmarkScores(PROJECT_ID, mockBenchmarkScores);

      expect(prisma.benchmarkScore.upsert).toHaveBeenCalledTimes(2);
    });
  });
});
