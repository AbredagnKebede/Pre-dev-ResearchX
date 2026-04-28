import { ExpertAgentService } from './expert-agent.service';
import { AgentRegistry } from '../agents/agent.registry';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ExpertAgent, TaskContext, AgentResult } from '../agents/agent.interface';

describe('ExpertAgentService', () => {
  let service: ExpertAgentService;
  let agentRegistry: { get: jest.Mock };
  let prisma: { researchProject: { findUnique: jest.Mock } };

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

  const baseTask = {
    task_id: TASK_ID,
    task_name: 'Market Analysis',
    assigned_agent: 'market_analysis_agent',
    research_project_id: PROJECT_ID,
  };

  const mockProject = {
    id: PROJECT_ID,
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

  beforeEach(() => {
    jest.clearAllMocks();
    agentRegistry = { get: jest.fn() };
    prisma = { researchProject: { findUnique: jest.fn() } };
    service = new ExpertAgentService(
      agentRegistry as unknown as AgentRegistry,
      prisma as unknown as PrismaService,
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

      expect(agentRegistry.get).toHaveBeenNthCalledWith(1, 'market_analysis_agent');
      expect(agentRegistry.get).toHaveBeenNthCalledWith(2, 'backup_agent');
    });

    it('returns error response when both primary and backup missing', async () => {
      agentRegistry.get.mockReturnValue(undefined);

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(false);
      expect(result.error).toEqual(
        expect.objectContaining({
          code: 'BACKUP_AGENT_NOT_FOUND',
          retryable: false,
        }),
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
      const prismaCalls = Object.keys(prisma).reduce<string[]>((acc, model) => {
        const modelObj = (prisma as any)[model];
        for (const method of Object.keys(modelObj)) {
          if (modelObj[method].mock?.calls?.length > 0) {
            acc.push(`${model}.${method}`);
          }
        }
        return acc;
      }, []);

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
        }),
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

      expect(mockAgent.execute).toHaveBeenCalledWith(expectedContext);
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
        new Error('Unexpected failure'),
      );

      const result = await service.executeTask(baseTask);

      expect(result.success).toBe(false);
      expect(result.result_data).toBeDefined();
      expect(result.markdown_report).toContain('Market Analysis');
      expect(result.error).toBeDefined();
    });

    it.each([
      ['rate limit exceeded', 'LLM_RATE_LIMIT'],
      ['too many requests sent', 'LLM_RATE_LIMIT'],
    ])('classifies "%s" as %s', async (errorMsg, expectedCode) => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(new Error(errorMsg));

      const result = await service.executeTask(baseTask);

      expect(result.error!.code).toBe(expectedCode);
    });

    it.each([
      ['request timed out', 'LLM_TIMEOUT'],
      ['connection timeout after 30s', 'LLM_TIMEOUT'],
    ])('classifies "%s" as %s', async (errorMsg, expectedCode) => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(new Error(errorMsg));

      const result = await service.executeTask(baseTask);

      expect(result.error!.code).toBe(expectedCode);
    });

    it('classifies "all llm providers failed" correctly', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new Error('all llm providers failed'),
      );

      const result = await service.executeTask(baseTask);

      expect(result.error!.code).toBe('LLM_ALL_PROVIDERS_FAILED');
    });

    it('classifies validation errors correctly', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new Error('validation failed: missing required field'),
      );

      const result = await service.executeTask(baseTask);

      expect(result.error!.code).toBe('LLM_RESPONSE_VALIDATION_FAILED');
    });

    it('defaults unknown errors to AGENT_EXECUTION_FAILED', async () => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(
        new Error('something completely unexpected'),
      );

      const result = await service.executeTask(baseTask);

      expect(result.error!.code).toBe('AGENT_EXECUTION_FAILED');
    });

    it.each([
      'rate limit exceeded',
      'too many requests',
      'timed out',
      'timeout',
    ])('marks "%s" as retryable: true', async (errorMsg) => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(new Error(errorMsg));

      const result = await service.executeTask(baseTask);

      expect(result.error!.retryable).toBe(true);
    });

    it.each([
      'validation failed',
      'all llm providers failed',
      'null reference error',
    ])('marks "%s" as retryable: false', async (errorMsg) => {
      (mockAgent.execute as jest.Mock).mockRejectedValue(new Error(errorMsg));

      const result = await service.executeTask(baseTask);

      expect(result.error!.retryable).toBe(false);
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
      const passedContext = (mockAgent.execute as jest.Mock).mock.calls[0][0] as TaskContext;
      expect(passedContext.research_project!.industry).toBeUndefined();
      expect(passedContext.research_project!.targetLocations).toBeUndefined();
      expect(passedContext.research_project!.constraints).toBeUndefined();
      expect(passedContext.research_project!.budgetRange).toBeUndefined();
      expect(passedContext.research_project!.timelineGoal).toBeUndefined();
    });
  });
});
