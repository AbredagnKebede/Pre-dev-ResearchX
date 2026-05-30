import { NotFoundException } from '@nestjs/common';
import { RefinementService } from './refinement.service';
import { PrismaService } from '../../../common/prisma/prisma.service';

describe('RefinementService', () => {
  let prisma: { researchTask: { findMany: jest.Mock } };
  let service: RefinementService;

  beforeEach(() => {
    prisma = { researchTask: { findMany: jest.fn() } };
    service = new RefinementService(prisma as unknown as PrismaService);
  });

  describe('getAvailableSections', () => {
    it('should_deduplicate_by_task_name_keeping_the_latest_completed_at', async () => {
      prisma.researchTask.findMany.mockResolvedValue([
        {
          id: 'b',
          taskId: 'ST-1',
          taskName: 'Market',
          assignedAgent: 'market_intelligence_ai',
          completedAt: new Date('2026-05-02T00:00:00Z'),
        },
        {
          id: 'a',
          taskId: 'ST-1',
          taskName: 'Market',
          assignedAgent: 'market_intelligence_ai',
          completedAt: new Date('2026-05-01T00:00:00Z'),
        },
        {
          id: 'c',
          taskId: 'ST-2',
          taskName: 'Finance',
          assignedAgent: 'finance_ai',
          completedAt: null,
        },
      ]);

      const result = await service.getAvailableSections('proj-1');

      expect(result).toHaveLength(2);
      const market = result.find(s => s.taskName === 'Market');
      expect(market?.completedAt).toEqual(new Date('2026-05-02T00:00:00Z'));
    });

    it('should_query_only_completed_tasks_for_the_project', async () => {
      prisma.researchTask.findMany.mockResolvedValue([]);

      await service.getAvailableSections('proj-1');

      expect(prisma.researchTask.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { researchProjectId: 'proj-1', status: 'completed' },
        })
      );
    });
  });

  describe('identifyAffectedTasks', () => {
    it('should_map_completed_tasks_to_affected_tasks_when_all_found', async () => {
      prisma.researchTask.findMany.mockResolvedValue([
        {
          id: 'row-1',
          taskId: 'ST-1',
          taskName: 'Market',
          assignedAgent: 'market_intelligence_ai',
        },
      ]);

      const result = await service.identifyAffectedTasks(['Market'], 'proj-1');

      expect(result).toEqual([
        {
          taskId: 'ST-1',
          taskName: 'Market',
          assignedAgent: 'market_intelligence_ai',
          originalTaskId: 'row-1',
        },
      ]);
    });

    it('should_throw_notfound_listing_available_sections_when_none_match', async () => {
      prisma.researchTask.findMany
        .mockResolvedValueOnce([]) // identify query: nothing matches
        .mockResolvedValueOnce([
          {
            id: 'row-9',
            taskId: 'ST-9',
            taskName: 'Legal',
            assignedAgent: 'legal_policy_ai',
            completedAt: new Date(),
          },
        ]); // getAvailableSections fallback

      await expect(
        service.identifyAffectedTasks(['Nonexistent'], 'proj-1')
      ).rejects.toThrow(/Available sections for refinement: Legal/);
    });

    it('should_throw_notfound_when_some_requested_sections_are_missing', async () => {
      prisma.researchTask.findMany
        .mockResolvedValueOnce([
          {
            id: 'row-1',
            taskId: 'ST-1',
            taskName: 'Market',
            assignedAgent: 'market_intelligence_ai',
          },
        ]) // identify: only Market found
        .mockResolvedValueOnce([]); // getAvailableSections fallback (empty)

      await expect(
        service.identifyAffectedTasks(['Market', 'Finance'], 'proj-1')
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getCachedTasks', () => {
    it('should_keep_the_first_seen_task_per_name_following_createdAt_desc_order', async () => {
      // Ordered createdAt-desc: row-new is most recent, row-old is older but has
      // a lexically-greater id — the fix must NOT pick row-old.
      prisma.researchTask.findMany.mockResolvedValue([
        {
          id: 'aaaa-newest',
          taskId: 'ST-1',
          taskName: 'Market',
          assignedAgent: 'market_intelligence_ai',
          resultData: { v: 'new' },
          markdownReport: 'new report',
        },
        {
          id: 'zzzz-older',
          taskId: 'ST-1',
          taskName: 'Market',
          assignedAgent: 'market_intelligence_ai',
          resultData: { v: 'old' },
          markdownReport: 'old report',
        },
      ]);

      const result = await service.getCachedTasks('proj-1', ['excluded']);

      expect(result).toHaveLength(1);
      expect(result[0]?.id).toBe('aaaa-newest');
      expect(result[0]?.resultData).toEqual({ v: 'new' });
    });

    it('should_default_null_markdown_report_to_empty_string', async () => {
      prisma.researchTask.findMany.mockResolvedValue([
        {
          id: 'row-1',
          taskId: 'ST-1',
          taskName: 'Market',
          assignedAgent: 'market_intelligence_ai',
          resultData: null,
          markdownReport: null,
        },
      ]);

      const result = await service.getCachedTasks('proj-1', []);

      expect(result[0]?.markdownReport).toBe('');
    });

    it('should_exclude_the_provided_task_ids_from_the_query', async () => {
      prisma.researchTask.findMany.mockResolvedValue([]);

      await service.getCachedTasks('proj-1', ['t1', 't2']);

      expect(prisma.researchTask.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { notIn: ['t1', 't2'] },
          }),
        })
      );
    });
  });
});
