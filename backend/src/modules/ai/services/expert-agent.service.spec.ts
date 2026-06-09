import { ExpertAgentService } from './expert-agent.service';
import { AgentRegistry } from '../agents/agent.registry';
import { PrismaService } from '../../../common/prisma/prisma.service';
import {
  ExpertAgent,
  TaskContext,
  AgentResult,
} from '../agents/agent.interface';
import { AgentExecutionError } from '../agents/base/base-expert-agent';
import {
  LLMAllProvidersFailedError,
  LLMOutputValidationError,
  LLMRateLimitError,
  LLMTimeoutError,
  LLMPermanentError,
  LLMProviderValidationError,
} from '../llm/errors/llm.errors';
import type { RetrievalResult } from '../retrieval/retrieval.types';
import type { RetrievalOrchestrationService } from '../retrieval/retrieval-orchestration.service';
import { RetrievalTransientError } from '../retrieval/retrieval.errors';

describe('ExpertAgentService', () => {
  let service: ExpertAgentService;
  let agentRegistry: { get: jest.Mock };
  let prisma: { researchProject: { findUnique: jest.Mock } };
  let retrievalService: { retrieveForExpertTask: jest.Mock };

  const PROJECT_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
  const TASK_ID = 'f9e8d7c6-b5a4-3210-fedc-ba0987654321';

  const mockAgent: ExpertAgent = {
    id: 'market_analysis_agent',
    name: 'Market Analysis Agent',
    description: 'Analyzes market data',
    capabilities: ['market_analysis'],
    knowledgeSources: ['market_db'],
    outputSchema: { result_data: {}, markdown_sections: ['## Market'] },
    execute: jest.fn(),
  };

  const mockBackupAgent: ExpertAgent = {
    id: 'backup_agent',
    name: 'Backup Agent',
    description: 'Fallback agent',
    capabilities: ['general'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: ['## Backup'] },
    execute: jest.fn(),
  };

  const mockOsintAgent: ExpertAgent = {
    id: 'osint_ai',
    name: 'OSINT AI',
    description: 'Open-source intelligence',
    capabilities: ['osint'],
    knowledgeSources: ['public_web'],
    outputSchema: { result_data: {}, markdown_sections: ['## OSINT'] },
    execute: jest.fn(),
  };

  const baseTask = {
    task_id: TASK_ID,
    task_name: 'Market Analysis',
    assigned_agent: 'market_analysis_agent',
    research_project_id: PROJECT_ID,
  };

  const mockProject = {
    id: PROJECT_ID,
    ownerId: 'owner-1',
    title: 'EV Charging Network',
    description: 'Feasibility study for EV charging stations',
    industry: 'Energy',
    targetLocations: ['US', 'EU'],
    constraints: ['Budget under $5M'],
    budgetRange: '$1M-$5M',
    timelineGoal: '6 months',
  };

  const mockAgentResult: AgentResult = {
    result_data: { key_findings: ['High demand in urban areas'] },
    markdown_report: '# Market Analysis\n\n## Findings\nHigh demand.',
  };

  const retrievalResult: RetrievalResult = {
    sources: [
      {
        id: 'src-1',
        title: 'EV market source',
        url: 'https://example.com/ev-market',
        publisher: 'example.com',
        retrieved_at: '2026-05-08T00:00:00.000Z',
        content_hash: 'hash-1',
        source_type: 'web',
        credibility_score: 0.7,
        snippet: 'EV charging demand evidence',
      },
    ],
    metadata: {
      provider: 'fixture',
      query: 'EV Charging Network Market Analysis',
      query_fingerprint: 'query-hash',
      retrieval_policy_version: 'retrieval-v1',
      retrieved_at: '2026-05-08T00:00:00.000Z',
      degraded: false,
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.RETRIEVAL_REQUIRED;
    agentRegistry = { get: jest.fn() };
    prisma = { researchProject: { findUnique: jest.fn() } };
    retrievalService = { retrieveForExpertTask: jest.fn() };
    service = new ExpertAgentService(
      agentRegistry as unknown as AgentRegistry,
      prisma as unknown as PrismaService
    );
  });

  // ─── Agent Resolution ─────────────────────────────────────────────
  describe('Agent resolution', () => {
    it('uses assigned agent from registry', async () => {
      agentRegistry.get.mockReturnValue(mockAgent);
      (mockAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      await service.executeTask(baseTask);

      expect(agentRegistry.get).toHaveBeenCalledWith('market_analysis_agent');
    });

    it('falls back to backup_agent when primary not found', async () => {
      agentRegistry.get
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce(mockBackupAgent);
      (mockBackupAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      await service.executeTask(baseTask);

      expect(agentRegistry.get).toHaveBeenNthCalledWith(
        1,
        'market_analysis_agent'
      );
      expect(agentRegistry.get).toHaveBeenNthCalledWith(2, 'backup_agent');
    });

    it('returns error response when both primary and backup missing', async () => {
      agentRegistry.get.mockReturnValue(undefined);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(false);
      expect(result.error).toEqual(
        expect.objectContaining({
          code: 'BACKUP_AGENT_NOT_FOUND',
          retryable: false,
        })
      );
    });
  });

  describe('Agent entitlement enforcement', () => {
    it('denies osint_ai execution for non-Premium+ project owners', async () => {
      prisma.researchProject.findUnique.mockResolvedValue({
        ...mockProject,
        owner: {
          subscriptions: [{ tier: 'basic' }],
        },
      });

      const result = await service.executeTask({
        ...baseTask,
        assigned_agent: 'osint_ai',
      });

      expect(result.success).toBe(false);
      expect(result.error).toEqual(
        expect.objectContaining({
          code: 'AGENT_ENTITLEMENT_REQUIRED',
          retryable: false,
        })
      );
      expect(agentRegistry.get).not.toHaveBeenCalled();
      expect(mockOsintAgent.execute).not.toHaveBeenCalled();
    });

    it('denies osint_ai execution when owner tier is missing', async () => {
      prisma.researchProject.findUnique.mockResolvedValue({
        ...mockProject,
        owner: { subscriptions: [] },
      });

      const result = await service.executeTask({
        ...baseTask,
        assigned_agent: 'osint_ai',
      });

      expect(result.success).toBe(false);
      expect(result.error).toEqual(
        expect.objectContaining({
          code: 'AGENT_ENTITLEMENT_REQUIRED',
          retryable: false,
        })
      );
      expect(agentRegistry.get).not.toHaveBeenCalled();
    });

    it('allows osint_ai execution for Premium+ project owners', async () => {
      prisma.researchProject.findUnique.mockResolvedValue({
        ...mockProject,
        owner: {
          subscriptions: [{ tier: 'premium' }],
        },
      });
      agentRegistry.get.mockReturnValue(mockOsintAgent);
      (mockOsintAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);

      const result = await service.executeTask({
        ...baseTask,
        assigned_agent: 'osint_ai',
      });

      expect(result.success).toBe(true);
      expect(agentRegistry.get).toHaveBeenCalledWith('osint_ai');
      expect(mockOsintAgent.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          assigned_agent: 'osint_ai',
          research_project_id: PROJECT_ID,
        }),
        expect.objectContaining({
          qualityRepair: expect.objectContaining({ enabled: true }),
        })
      );
    });
  });

  // ─── Pure Execution (No DB Writes) ────────────────────────────────
  describe('Pure execution (no DB writes)', () => {
    it('does NOT call any prisma write methods', async () => {
      agentRegistry.get.mockReturnValue(mockAgent);
      (mockAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      await service.executeTask(baseTask);

      // The service should ONLY read, never write
      const prismaModels = prisma as unknown as Record<
        string,
        Record<string, { mock?: { calls?: unknown[] } }>
      >;
      const prismaCalls = Object.keys(prismaModels).reduce<string[]>(
        (acc, model) => {
          const modelObj = prismaModels[model] ?? {};
          for (const method of Object.keys(modelObj)) {
            if ((modelObj[method]?.mock?.calls?.length ?? 0) > 0) {
              acc.push(`${model}.${method}`);
            }
          }
          return acc;
        },
        []
      );

      expect(prismaCalls).toEqual(['researchProject.findUnique']);
    });

    it('only calls prisma.researchProject.findUnique for context', async () => {
      agentRegistry.get.mockReturnValue(mockAgent);
      (mockAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      await service.executeTask(baseTask);

      expect(prisma.researchProject.findUnique).toHaveBeenCalledTimes(1);
      expect(prisma.researchProject.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: PROJECT_ID },
        })
      );
    });
  });

  // ─── Happy Path ───────────────────────────────────────────────────
  describe('Happy path', () => {
    it('returns success: true with agent result', async () => {
      agentRegistry.get.mockReturnValue(mockAgent);
      (mockAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(true);
      expect(result.result_data).toEqual(mockAgentResult.result_data);
      expect(result.markdown_report).toBe(mockAgentResult.markdown_report);
      expect(result.error).toBeUndefined();
    });

    it('builds correct TaskContext from project data', async () => {
      agentRegistry.get.mockReturnValue(mockAgent);
      (mockAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      await service.executeTask(baseTask);

      const expectedContext: TaskContext = {
        task_id: TASK_ID,
        task_name: 'Market Analysis',
        assigned_agent: 'market_analysis_agent',
        research_project_id: PROJECT_ID,
        tenant_id: 'owner-1',
        tenant_tier: 'free',
        research_project: {
          title: 'EV Charging Network',
          description: 'Feasibility study for EV charging stations',
          industry: 'Energy',
          targetLocations: ['US', 'EU'],
          constraints: ['Budget under $5M'],
          budgetRange: '$1M-$5M',
          timelineGoal: '6 months',
        },
      };

      expect(mockAgent.execute).toHaveBeenCalledWith(
        expectedContext,
        expect.objectContaining({
          qualityRepair: expect.objectContaining({
            enabled: true,
            maxAttempts: 1,
            minSources: 0,
          }),
        })
      );
    });

    it('passes retrieved evidence into the agent context and attaches retrieval audit', async () => {
      service = new ExpertAgentService(
        agentRegistry as unknown as AgentRegistry,
        prisma as unknown as PrismaService,
        retrievalService as unknown as RetrievalOrchestrationService
      );
      agentRegistry.get.mockReturnValue(mockAgent);
      retrievalService.retrieveForExpertTask.mockResolvedValue(retrievalResult);
      (mockAgent.execute as jest.Mock).mockResolvedValue({
        ...mockAgentResult,
        result_data: {
          sources: [
            {
              id: 'src-1',
              title: 'EV market source',
              url: 'https://example.com/ev-market',
              retrieved_at: '2026-05-08T00:00:00.000Z',
            },
          ],
          claims: [
            {
              claim: 'EV charging demand is growing.',
              confidence: 'medium',
              evidence_ids: ['src-1'],
            },
          ],
          assumptions: [
            'Charging demand remains concentrated near urban corridors.',
          ],
          limitations: ['Only public market evidence was retrieved.'],
          data_freshness: 'Sources retrieved on 2026-05-08.',
          confidence: 'medium',
        },
      });
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      const result = await service.executeTask(baseTask);

      expect(retrievalService.retrieveForExpertTask).toHaveBeenCalledWith(
        expect.objectContaining({
          task_id: TASK_ID,
          research_project: expect.objectContaining({
            title: 'EV Charging Network',
          }),
        })
      );
      expect(mockAgent.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          retrieved_evidence: retrievalResult.sources,
          retrieval_meta: retrievalResult.metadata,
        }),
        expect.objectContaining({
          qualityRepair: expect.objectContaining({
            enabled: true,
            minSources: 1,
          }),
        })
      );
      expect(result.success).toBe(true);
      expect(result.result_data.retrieval_audit).toMatchObject({
        provider: 'fixture',
        sources: retrievalResult.sources,
      });
    });

    it('rejects agent output that does not ground claims in retrieved evidence', async () => {
      service = new ExpertAgentService(
        agentRegistry as unknown as AgentRegistry,
        prisma as unknown as PrismaService,
        retrievalService as unknown as RetrievalOrchestrationService
      );
      agentRegistry.get.mockReturnValue(mockAgent);
      retrievalService.retrieveForExpertTask.mockResolvedValue(retrievalResult);
      (mockAgent.execute as jest.Mock).mockResolvedValue({
        ...mockAgentResult,
        result_data: {
          sources: [
            {
              id: 'src-1',
              title: 'EV market source',
              url: 'https://example.com/ev-market',
              retrieved_at: '2026-05-08T00:00:00.000Z',
            },
          ],
          claims: [
            {
              claim: 'Unsupported claim.',
              confidence: 'low',
              evidence_ids: ['unknown-source'],
            },
          ],
          assumptions: [],
          limitations: [],
          data_freshness: 'Sources retrieved on 2026-05-08.',
          confidence: 'low',
        },
      });
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(false);
      expect(result.error).toMatchObject({
        code: 'EVIDENCE_GROUNDING_FAILED',
        retryable: true,
      });
    });

    it('skips retrieval when provider is unconfigured and strict retrieval is not required', async () => {
      service = new ExpertAgentService(
        agentRegistry as unknown as AgentRegistry,
        prisma as unknown as PrismaService,
        {
          isConfigured: jest.fn(() => false),
          retrieveForExpertTask: jest.fn(),
        } as unknown as RetrievalOrchestrationService
      );
      agentRegistry.get.mockReturnValue(mockAgent);
      (mockAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(true);
      expect(mockAgent.execute).toHaveBeenCalledWith(
        expect.not.objectContaining({
          retrieved_evidence: expect.anything(),
        }),
        expect.objectContaining({
          qualityRepair: expect.objectContaining({ enabled: true }),
        })
      );
    });

    it('fails when retrieval is required and provider is unconfigured', async () => {
      process.env.RETRIEVAL_REQUIRED = 'true';
      service = new ExpertAgentService(
        agentRegistry as unknown as AgentRegistry,
        prisma as unknown as PrismaService,
        {
          isConfigured: jest.fn(() => false),
          retrieveForExpertTask: jest
            .fn()
            .mockRejectedValue(new Error('provider not configured')),
        } as unknown as RetrievalOrchestrationService
      );
      agentRegistry.get.mockReturnValue(mockAgent);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('surfaces RetrievalTransientError as retryable for BullMQ task retries', async () => {
      const transient = new RetrievalTransientError(
        'Brave Search timeout',
        'RETRIEVAL_SEARCH_TRANSIENT'
      );
      service = new ExpertAgentService(
        agentRegistry as unknown as AgentRegistry,
        prisma as unknown as PrismaService,
        {
          isConfigured: jest.fn(() => true),
          retrieveForExpertTask: jest.fn().mockRejectedValue(transient),
        } as unknown as RetrievalOrchestrationService
      );
      agentRegistry.get.mockReturnValue(mockAgent);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(false);
      expect(result.error).toMatchObject({
        code: 'RETRIEVAL_TRANSIENT',
        retryable: true,
      });
      expect(mockAgent.execute).not.toHaveBeenCalled();
    });
  });

  // ─── Error Handling ───────────────────────────────────────────────
  describe('Error handling', () => {
    beforeEach(() => {
      agentRegistry.get.mockReturnValue(mockAgent);
      prisma.researchProject.findUnique.mockResolvedValue(mockProject);
    });

    it('returns success: false with fallback on agent exception', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new Error('Unexpected failure')
      );

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(false);
      expect(result.result_data).toBeDefined();
      expect(result.markdown_report).toContain('Market Analysis');
      expect(result.error).toBeDefined();
    });

    // ── Classification: class-based, not string-matching ──────────────────

    it('classifies LLMRateLimitError as LLM_RATE_LIMIT', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMRateLimitError('google')
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.code).toBe('LLM_RATE_LIMIT');
    });

    it('classifies LLMTimeoutError as LLM_TIMEOUT', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMTimeoutError('google', 30000)
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.code).toBe('LLM_TIMEOUT');
    });

    it('classifies LLMAllProvidersFailedError as LLM_ALL_PROVIDERS_FAILED', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMAllProvidersFailedError([
          { provider: 'google', error: new Error('timeout') },
        ])
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.code).toBe('LLM_ALL_PROVIDERS_FAILED');
    });

    it('classifies LLMOutputValidationError as LLM_OUTPUT_VALIDATION_FAILED', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMOutputValidationError('JSON parse failed after 3 attempts', 3)
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.code).toBe('LLM_OUTPUT_VALIDATION_FAILED');
    });

    it('classifies LLMPermanentError as LLM_PERMANENT_ERROR', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMPermanentError('Invalid API key', 'google')
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.code).toBe('LLM_PERMANENT_ERROR');
    });

    it('defaults unknown plain Error to AGENT_EXECUTION_FAILED', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new Error('something completely unexpected')
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.code).toBe('AGENT_EXECUTION_FAILED');
    });

    it('classifies structured LLM errors through an error cause chain', async () => {
      const wrapped = new AgentExecutionError(
        'Agent wrapper',
        'market_analysis_agent',
        TASK_ID,
        new LLMTimeoutError('google', 30000)
      );
      (mockAgent.execute as jest.Mock).mockRejectedValue(wrapped);

      const result = await service.executeTask(baseTask);

      expect(result.error).toMatchObject({
        code: 'LLM_TIMEOUT',
        message: 'Request to google timed out after 30000ms',
        retryable: true,
      });
    });

    // ── Retryability: driven by instanceof, not string matching ───────────

    it('marks LLMRateLimitError as retryable: true', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMRateLimitError('google')
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.retryable).toBe(true);
    });

    it('marks LLMTimeoutError as retryable: true', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMTimeoutError('google', 30000)
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.retryable).toBe(true);
    });

    it('marks LLMAllProvidersFailedError as retryable: true (transient — provider may recover)', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMAllProvidersFailedError([
          { provider: 'google', error: new Error('503') },
        ])
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.retryable).toBe(true);
    });

    it('marks LLMOutputValidationError as retryable: true (model can self-correct on retry)', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMOutputValidationError(
          'JSON parse/validation failed after 3 attempts',
          3
        )
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.retryable).toBe(true);
    });

    it('marks LLMPermanentError as retryable: false', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMPermanentError('Invalid API key', 'google')
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.retryable).toBe(false);
    });

    it('marks LLMProviderValidationError (HTTP 400) as retryable: false', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new LLMProviderValidationError('google', 'bad request', 400)
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.retryable).toBe(false);
    });

    it('marks unknown plain Error as retryable: false (safe default)', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new Error('null reference error')
      );
      const result = await service.executeTask(baseTask);
      expect(result.error!.retryable).toBe(false);
    });

    it('marks permanent provider validation errors in a cause chain as non-retryable', async () => {
      const wrapped = new AgentExecutionError(
        'Agent wrapper',
        'market_analysis_agent',
        TASK_ID,
        new LLMProviderValidationError('google', 'bad request', 400)
      );
      (mockAgent.execute as jest.Mock).mockRejectedValue(wrapped);

      const result = await service.executeTask(baseTask);

      expect(result.error).toMatchObject({
        code: 'LLM_PROVIDER_VALIDATION_FAILED',
        message: 'Validation error for google: bad request',
        retryable: false,
      });
    });
  });

  // ─── Edge Cases ───────────────────────────────────────────────────
  describe('Edge cases', () => {
    it('throws when researchProject not found', async () => {
      agentRegistry.get.mockReturnValue(mockAgent);
      prisma.researchProject.findUnique.mockResolvedValue(null);

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(false);
      expect(result.error!.message).toContain('Research project not found');
    });

    it('handles null industry/constraints/etc in project data', async () => {
      agentRegistry.get.mockReturnValue(mockAgent);
      (mockAgent.execute as jest.Mock).mockResolvedValue(mockAgentResult);
      prisma.researchProject.findUnique.mockResolvedValue({
        ...mockProject,
        industry: null,
        targetLocations: null,
        constraints: null,
        budgetRange: null,
        timelineGoal: null,
      });

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(true);
      const passedContext = (mockAgent.execute as jest.Mock).mock
        .calls[0][0] as TaskContext;
      expect(passedContext.research_project!.industry).toBeUndefined();
      expect(passedContext.research_project!.targetLocations).toBeUndefined();
      expect(passedContext.research_project!.constraints).toBeUndefined();
      expect(passedContext.research_project!.budgetRange).toBeUndefined();
      expect(passedContext.research_project!.timelineGoal).toBeUndefined();
    });
  });
});
