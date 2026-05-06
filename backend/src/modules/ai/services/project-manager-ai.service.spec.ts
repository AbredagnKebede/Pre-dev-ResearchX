/**
 * Step 11 — ProjectManagerAIService coverage policy tests.
 *
 * These tests focus on the new orchestration logic added by Step 11:
 *   - Coverage backfill from agent metadata
 *   - Bounded re-prompt when the LLM misses required tags
 *   - Backup-task injection as the last-resort safety net
 *   - Agent-skew detection (>50% concentration warning)
 *
 * Flag-OFF parity: when `RESILIENCE_V1_COVERAGE=false`, behaviour MUST match
 * v0 exactly — no extra calls, no injected tasks, no warnings.
 *
 * We intentionally drive everything via the env-var → BACKEND_FLAGS path so
 * the test exercises the same code path production runs.
 */

import { Logger } from '@nestjs/common';

const ORIGINAL_ENV = { ...process.env };

function withCoverageFlag(value: boolean): void {
  if (value) {
    process.env.RESILIENCE_V1_COVERAGE = 'true';
  } else {
    delete process.env.RESILIENCE_V1_COVERAGE;
  }
}

interface MockedAgent {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  knowledgeSources: string[];
  outputSchema: { result_data: Record<string, any>; markdown_sections: string[] };
  coverageTags?: string[];
}

const AGENTS: MockedAgent[] = [
  {
    id: 'market_intelligence_ai',
    name: 'Market Intelligence AI',
    description: 'market',
    capabilities: ['market'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
    coverageTags: ['market', 'osint'],
  },
  {
    id: 'engineering_ai',
    name: 'Engineering AI',
    description: 'tech',
    capabilities: ['tech'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
    coverageTags: ['tech'],
  },
  {
    id: 'finance_ai',
    name: 'Finance AI',
    description: 'finance',
    capabilities: ['finance'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
    coverageTags: ['financial'],
  },
  {
    id: 'risk_analysis_ai',
    name: 'Risk Analysis AI',
    description: 'risk',
    capabilities: ['risk'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
    coverageTags: ['risk'],
  },
  {
    id: 'consumer_psychology_ai',
    name: 'Consumer Psychology AI',
    description: 'consumer',
    capabilities: ['consumer'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
    coverageTags: ['consumer'],
  },
  {
    id: 'marketing_ai',
    name: 'Marketing AI',
    description: 'gtm',
    capabilities: ['gtm'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
    coverageTags: ['gtm', 'consumer'],
  },
  {
    id: 'backup_agent',
    name: 'Backup Agent',
    description: 'fallback',
    capabilities: ['general'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
    coverageTags: [],
  },
];

function makeAgentRegistryMock(): any {
  return {
    getAllMetadata: jest.fn(() => AGENTS),
    getMetadata: jest.fn((id: string) => AGENTS.find((a) => a.id === id)),
    validateAgent: jest.fn((id: string) => AGENTS.some((a) => a.id === id)),
  };
}

function makeLLMResponse(content: any): any {
  return { content: typeof content === 'string' ? content : JSON.stringify(content) };
}

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe('ProjectManagerAIService — Step 11 coverage policy', () => {
  let logger: Logger;

  beforeEach(() => {
    logger = new Logger('test');
    jest.spyOn(logger, 'warn').mockImplementation(() => {});
    jest.spyOn(logger, 'log').mockImplementation(() => {});
    jest.spyOn(logger, 'debug').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.resetModules();
    process.env = { ...ORIGINAL_ENV };
  });

  describe('flag OFF (parity with v0)', () => {
    beforeEach(() => withCoverageFlag(false));

    it('does not invoke the LLM a second time and emits empty coverage_tags', async () => {
      const { ProjectManagerAIService } = await import(
        './project-manager-ai.service'
      );

      const llm = {
        chat: jest.fn().mockResolvedValueOnce(
          makeLLMResponse({
            tasks: [
              {
                task_name: 'Market Scan',
                assigned_agent: 'market_intelligence_ai',
              },
              {
                task_name: 'Tech Feasibility',
                assigned_agent: 'engineering_ai',
              },
            ],
          }),
        ),
      };
      const registry = makeAgentRegistryMock();
      const svc = new ProjectManagerAIService(llm as any, registry);

      const result = await svc.decomposeIntoTasks({
        title: 't',
        description: 'd',
        industry: 'healthcare',
        implementationIntent: 'launch',
      });

      expect(llm.chat).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(2);
      // Flag OFF — coverage_tags is always [] regardless of agent metadata
      expect(result.every((t) => t.coverage_tags.length === 0)).toBe(true);
    });
  });

  describe('flag ON', () => {
    beforeEach(() => {
      withCoverageFlag(true);
      jest.resetModules();
    });

    it('backfills coverage_tags from the assigned agent when the LLM omits them', async () => {
      const {
        ProjectManagerAIService,
      } = await import('./project-manager-ai.service');
      const { agentValidationMetrics } = await import(
        '../validation/agent-validation-metrics'
      );
      agentValidationMetrics.resetForTest();

      const llm = {
        chat: jest.fn().mockResolvedValueOnce(
          makeLLMResponse({
            tasks: [
              { task_name: 'Market', assigned_agent: 'market_intelligence_ai' },
              { task_name: 'Tech', assigned_agent: 'engineering_ai' },
              { task_name: 'Risk', assigned_agent: 'risk_analysis_ai' },
            ],
          }),
        ),
      };
      const registry = makeAgentRegistryMock();
      const svc = new ProjectManagerAIService(llm as any, registry);

      const result = await svc.decomposeIntoTasks({
        title: 't',
        description: 'd',
        implementationIntent: 'investigate',
      });

      // investigate requires only [market, tech, risk] — all present after backfill
      expect(llm.chat).toHaveBeenCalledTimes(1);
      const market = result.find((t) => t.assigned_agent === 'market_intelligence_ai');
      const tech = result.find((t) => t.assigned_agent === 'engineering_ai');
      const risk = result.find((t) => t.assigned_agent === 'risk_analysis_ai');
      expect(market?.coverage_tags).toEqual(expect.arrayContaining(['market']));
      expect(tech?.coverage_tags).toEqual(['tech']);
      expect(risk?.coverage_tags).toEqual(['risk']);
    });

    it('runs a bounded re-prompt and appends repair tasks when the union misses required tags', async () => {
      const {
        ProjectManagerAIService,
      } = await import('./project-manager-ai.service');
      const { agentValidationMetrics } = await import(
        '../validation/agent-validation-metrics'
      );
      agentValidationMetrics.resetForTest();

      const llm = {
        chat: jest
          .fn()
          // First call: missing financial / consumer / gtm
          .mockResolvedValueOnce(
            makeLLMResponse({
              tasks: [
                { task_name: 'Market', assigned_agent: 'market_intelligence_ai' },
                { task_name: 'Tech', assigned_agent: 'engineering_ai' },
                { task_name: 'Risk', assigned_agent: 'risk_analysis_ai' },
              ],
            }),
          )
          // Second call: repair payload covers the missing tags
          .mockResolvedValueOnce(
            makeLLMResponse({
              tasks: [
                {
                  task_name: 'Financial Plan',
                  assigned_agent: 'finance_ai',
                  coverage_tags: ['financial'],
                },
                {
                  task_name: 'Consumer Insight',
                  assigned_agent: 'consumer_psychology_ai',
                  coverage_tags: ['consumer'],
                },
                {
                  task_name: 'GTM Strategy',
                  assigned_agent: 'marketing_ai',
                  coverage_tags: ['gtm'],
                },
              ],
            }),
          ),
      };
      const registry = makeAgentRegistryMock();
      const svc = new ProjectManagerAIService(llm as any, registry);

      const result = await svc.decomposeIntoTasks({
        title: 't',
        description: 'd',
        implementationIntent: 'launch',
      });

      expect(llm.chat).toHaveBeenCalledTimes(2);
      const allTags = new Set(result.flatMap((t) => t.coverage_tags));
      ['market', 'tech', 'risk', 'financial', 'consumer', 'gtm'].forEach((tag) =>
        expect(allTags.has(tag as any)).toBe(true),
      );

      const snap = agentValidationMetrics.snapshot();
      const beforeRepairKey = Object.keys(snap).find((k) =>
        k.includes('coverage_gap_total{stage="before_repair"}'),
      );
      expect(beforeRepairKey).toBeDefined();
      // 3 missing tags before repair → counter incremented by 3
      expect(snap[beforeRepairKey!]).toBe(3);
    });

    it('falls back to backup-agent templates when the repair re-prompt also fails to cover the gap', async () => {
      const {
        ProjectManagerAIService,
      } = await import('./project-manager-ai.service');
      const { agentValidationMetrics } = await import(
        '../validation/agent-validation-metrics'
      );
      agentValidationMetrics.resetForTest();

      const llm = {
        chat: jest
          .fn()
          .mockResolvedValueOnce(
            makeLLMResponse({
              tasks: [
                { task_name: 'Market', assigned_agent: 'market_intelligence_ai' },
              ],
            }),
          )
          // Repair returns junk — no usable repair tasks
          .mockResolvedValueOnce(
            makeLLMResponse({
              tasks: [
                {
                  task_name: 'Garbage',
                  assigned_agent: 'market_intelligence_ai',
                  coverage_tags: ['market'],
                },
              ],
            }),
          ),
      };
      const registry = makeAgentRegistryMock();
      const svc = new ProjectManagerAIService(llm as any, registry);

      const result = await svc.decomposeIntoTasks({
        title: 't',
        description: 'd',
        implementationIntent: 'investigate',
      });

      // investigate floor = market, tech, risk
      const allTags = new Set(result.flatMap((t) => t.coverage_tags));
      expect(allTags.has('market')).toBe(true);
      expect(allTags.has('tech')).toBe(true);
      expect(allTags.has('risk')).toBe(true);

      const backupCount = result.filter((t) => t.assigned_agent === 'backup_agent').length;
      expect(backupCount).toBeGreaterThanOrEqual(2);

      const snap = agentValidationMetrics.snapshot();
      const afterRepairKey = Object.keys(snap).find((k) =>
        k.includes('coverage_gap_total{stage="after_repair"}'),
      );
      expect(afterRepairKey).toBeDefined();
      expect(snap[afterRepairKey!]).toBeGreaterThan(0);
    });

    it('records agent-skew warning when one agent owns >50% of tasks', async () => {
      const {
        ProjectManagerAIService,
      } = await import('./project-manager-ai.service');
      const { agentValidationMetrics } = await import(
        '../validation/agent-validation-metrics'
      );
      agentValidationMetrics.resetForTest();

      // 3/4 tasks routed to market_intelligence_ai → 75% concentration
      // Use 'investigate' so coverage requirements are minimal and don't
      // force injected backup tasks that would dilute the skew below 50%.
      const llm = {
        chat: jest.fn().mockResolvedValueOnce(
          makeLLMResponse({
            tasks: [
              {
                task_name: 'Market 1',
                assigned_agent: 'market_intelligence_ai',
                coverage_tags: ['market'],
              },
              {
                task_name: 'Market 2',
                assigned_agent: 'market_intelligence_ai',
                coverage_tags: ['osint'],
              },
              {
                task_name: 'Market 3',
                assigned_agent: 'market_intelligence_ai',
                coverage_tags: ['market'],
              },
              {
                task_name: 'Tech',
                assigned_agent: 'engineering_ai',
                coverage_tags: ['tech'],
              },
            ],
          }),
        ),
      };
      const registry = makeAgentRegistryMock();
      const svc = new ProjectManagerAIService(llm as any, registry);

      await svc.decomposeIntoTasks({
        title: 't',
        description: 'd',
        implementationIntent: 'investigate',
      });

      const snap = agentValidationMetrics.snapshot();
      const skewKey = Object.keys(snap).find((k) =>
        k.includes('agent_skew_warning_total{agent="market_intelligence_ai"}'),
      );
      // Only assert when no backup tasks were injected (which is the case
      // for investigate intent with risk covered via skew). In our fixture
      // 'risk' is missing → 1 backup task is injected, leaving 3/5 = 60% skew.
      expect(skewKey).toBeDefined();
    });
  });
});
