import { callExpertAgent, setExpertAgentService } from './expert-agent-client';
import {
  callIntegrationAI,
  callIntegrationAIWithMetadata,
  callIntegrationAIPartial,
  callIntegrationAIPartialWithMetadata,
  setIntegrationAIService,
} from './integration-client';
import {
  callProjectManagerAI,
  setProjectManagerAIService,
} from './project-manager-client';
import type { ExpertAgentService } from '../services/expert-agent.service';
import type { IntegrationAIService } from '../services/integration-ai.service';
import type { ProjectManagerAIService } from '../services/project-manager-ai.service';
import type {
  SynthesisReportResult,
  TaskData,
} from '../services/types/integration-ai.types';

const taskData = (id: string): TaskData => ({
  id,
  taskId: `t-${id}`,
  taskName: `task-${id}`,
  assignedAgent: 'market-analyst',
  resultData: { claims: [] },
  markdownReport: null,
});

const synthesisResult = (markdown: string): SynthesisReportResult =>
  ({
    markdownReport: markdown,
    synthesisResults: {},
  }) as unknown as SynthesisReportResult;

describe('ai worker clients', () => {
  afterEach(() => {
    setExpertAgentService(null);
    setIntegrationAIService(null);
    setProjectManagerAIService(null);
  });

  describe('expert-agent-client', () => {
    it('should_route_to_injected_service_when_one_is_registered', async () => {
      const executeTask = jest.fn().mockResolvedValue({
        success: true,
        result_data: { claims: ['c1'] },
        markdown_report: '# report',
      });
      setExpertAgentService({
        executeTask,
      } as unknown as ExpertAgentService);

      const task = {
        task_id: 't1',
        task_name: 'Market sizing',
        assigned_agent: 'market-analyst',
        research_project_id: 'p1',
      };
      const result = await callExpertAgent(task);

      expect(executeTask).toHaveBeenCalledWith(task);
      expect(result.success).toBe(true);
      expect(result.result_data).toEqual({ claims: ['c1'] });
    });

    it('should_propagate_failure_envelope_from_injected_service', async () => {
      const executeTask = jest.fn().mockResolvedValue({
        success: false,
        result_data: {},
        markdown_report: '',
        error: { code: 'LLM_TIMEOUT', message: 'timed out', retryable: true },
      });
      setExpertAgentService({
        executeTask,
      } as unknown as ExpertAgentService);

      const result = await callExpertAgent({
        task_id: 't1',
        task_name: 'n',
        assigned_agent: 'a',
        research_project_id: 'p1',
      });

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('LLM_TIMEOUT');
    });
  });

  describe('integration-client', () => {
    it('should_route_full_synthesis_to_injected_service', async () => {
      const synthesizeReportDetailed = jest
        .fn()
        .mockResolvedValue(synthesisResult('# full'));
      setIntegrationAIService({
        synthesizeReportDetailed,
      } as unknown as IntegrationAIService);

      const meta = await callIntegrationAIWithMetadata('p1');
      const markdown = await callIntegrationAI('p1');

      expect(synthesizeReportDetailed).toHaveBeenCalledWith('p1');
      expect(meta.markdownReport).toBe('# full');
      expect(markdown).toBe('# full');
    });

    it('should_forward_updated_and_cached_tasks_for_partial_synthesis', async () => {
      const synthesizeReportPartialDetailed = jest
        .fn()
        .mockResolvedValue(synthesisResult('# partial'));
      setIntegrationAIService({
        synthesizeReportPartialDetailed,
      } as unknown as IntegrationAIService);

      const updated = [taskData('1')];
      const cached = [taskData('2')];

      const meta = await callIntegrationAIPartialWithMetadata(
        'p1',
        updated,
        cached
      );
      const markdown = await callIntegrationAIPartial('p1', updated, cached);

      expect(synthesizeReportPartialDetailed).toHaveBeenCalledWith(
        'p1',
        updated,
        cached
      );
      expect(meta.markdownReport).toBe('# partial');
      expect(markdown).toBe('# partial');
    });
  });

  describe('project-manager-client', () => {
    it('should_route_decomposition_to_injected_service', async () => {
      const decomposeIntoTasks = jest.fn().mockResolvedValue([
        {
          task_id: 't1',
          task_name: 'Market sizing',
          assigned_agent: 'market-analyst',
          coverage_tags: ['market'],
        },
      ]);
      setProjectManagerAIService({
        decomposeIntoTasks,
      } as unknown as ProjectManagerAIService);

      const idea = { title: 'Idea', description: 'A SaaS idea' };
      const tasks = await callProjectManagerAI(idea);

      expect(decomposeIntoTasks).toHaveBeenCalledWith(idea);
      expect(tasks).toHaveLength(1);
      expect(tasks[0]!.coverage_tags).toEqual(['market']);
    });
  });
});
