import { ResearchDataRepository } from './research-data.repository';
import type { PrismaService } from '../../../../common/prisma/prisma.service';
import type { TaskData } from '../types/integration-ai.types';

interface PrismaMock {
  researchProject: { findUnique: jest.Mock };
  researchTask: { findMany: jest.Mock };
}

function makePrisma(): PrismaMock {
  return {
    researchProject: { findUnique: jest.fn() },
    researchTask: { findMany: jest.fn() },
  };
}

const PROJECT_ROW = {
  id: 'proj-1',
  title: 'Solar startup',
  description: 'A solar venture',
  industry: 'energy',
  targetLocations: ['US'],
  constraints: ['budget'],
  budgetRange: '1M-5M',
  timelineGoal: '12 months',
};

const TASK_ROW = {
  id: 'row-1',
  taskId: 'ST-001',
  taskName: 'Market Analysis',
  assignedAgent: 'market_intelligence_ai',
  resultData: { claims: [] },
  markdownReport: '## Market',
};

function makeRepo(prisma: PrismaMock): ResearchDataRepository {
  return new ResearchDataRepository(prisma as unknown as PrismaService);
}

function makeTask(overrides: Partial<TaskData> = {}): TaskData {
  return {
    id: overrides.id ?? 'row-1',
    taskId: overrides.taskId ?? 'ST-001',
    taskName: overrides.taskName ?? 'Market Analysis',
    assignedAgent: overrides.assignedAgent ?? 'market_intelligence_ai',
    resultData: overrides.resultData ?? {},
    markdownReport: overrides.markdownReport ?? null,
  };
}

describe('ResearchDataRepository', () => {
  describe('loadProjectData', () => {
    it('should_return_mapped_project_when_found', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique.mockResolvedValue(PROJECT_ROW);

      const result = await makeRepo(prisma).loadProjectData('proj-1');

      expect(prisma.researchProject.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'proj-1' } })
      );
      expect(result).toEqual(PROJECT_ROW);
    });

    it('should_throw_when_project_not_found', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique.mockResolvedValue(null);

      await expect(makeRepo(prisma).loadProjectData('missing')).rejects.toThrow(
        'Research project not found: missing'
      );
    });
  });

  describe('loadCompletedTasks', () => {
    it('should_query_only_completed_tasks_ordered_by_taskId', async () => {
      const prisma = makePrisma();
      prisma.researchTask.findMany.mockResolvedValue([TASK_ROW]);

      const result = await makeRepo(prisma).loadCompletedTasks('proj-1');

      expect(prisma.researchTask.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { researchProjectId: 'proj-1', status: 'completed' },
          orderBy: { taskId: 'asc' },
        })
      );
      expect(result).toEqual([
        {
          id: 'row-1',
          taskId: 'ST-001',
          taskName: 'Market Analysis',
          assignedAgent: 'market_intelligence_ai',
          resultData: { claims: [] },
          markdownReport: '## Market',
        },
      ]);
    });

    it('should_return_empty_array_when_no_tasks_completed', async () => {
      const prisma = makePrisma();
      prisma.researchTask.findMany.mockResolvedValue([]);

      const result = await makeRepo(prisma).loadCompletedTasks('proj-1');

      expect(result).toEqual([]);
    });
  });

  describe('loadResearchData', () => {
    it('should_load_project_and_tasks_concurrently', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique.mockResolvedValue(PROJECT_ROW);
      prisma.researchTask.findMany.mockResolvedValue([TASK_ROW]);

      const result = await makeRepo(prisma).loadResearchData('proj-1');

      expect(result.projectData.id).toBe('proj-1');
      expect(result.tasksData).toHaveLength(1);
    });

    it('should_reject_when_project_missing_even_if_tasks_resolve', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique.mockResolvedValue(null);
      prisma.researchTask.findMany.mockResolvedValue([]);

      await expect(
        makeRepo(prisma).loadResearchData('missing')
      ).rejects.toThrow('Research project not found: missing');
    });
  });

  describe('combineTasks', () => {
    const repo = makeRepo(makePrisma());

    it('should_let_updated_tasks_override_cached_tasks_by_name', () => {
      const cached = [makeTask({ taskName: 'Market', markdownReport: 'old' })];
      const updated = [makeTask({ taskName: 'Market', markdownReport: 'new' })];

      const result = repo.combineTasks(updated, cached);

      expect(result).toHaveLength(1);
      expect(result[0]?.markdownReport).toBe('new');
    });

    it('should_merge_distinct_tasks_from_both_sets', () => {
      const cached = [makeTask({ taskName: 'Market', taskId: 'ST-002' })];
      const updated = [makeTask({ taskName: 'Finance', taskId: 'ST-001' })];

      const result = repo.combineTasks(updated, cached);

      expect(result).toHaveLength(2);
    });

    it('should_sort_results_by_numeric_taskId', () => {
      const cached = [
        makeTask({ taskName: 'C', taskId: 'ST-003' }),
        makeTask({ taskName: 'A', taskId: 'ST-001' }),
      ];
      const updated = [makeTask({ taskName: 'B', taskId: 'ST-002' })];

      const result = repo.combineTasks(updated, cached);

      expect(result.map(t => t.taskId)).toEqual(['ST-001', 'ST-002', 'ST-003']);
    });

    it('should_treat_unparseable_taskId_as_zero_when_sorting', () => {
      const cached = [makeTask({ taskName: 'X', taskId: 'bogus' })];
      const updated = [makeTask({ taskName: 'Y', taskId: 'ST-001' })];

      const result = repo.combineTasks(updated, cached);

      expect(result[0]?.taskName).toBe('X');
    });
  });
});
