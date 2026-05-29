import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';

export interface AffectedTask {
  taskId: string;
  taskName: string;
  assignedAgent: string;
  originalTaskId: string; // ID of the original task in research_tasks
}

export interface CachedTask {
  id: string;
  taskId: string;
  taskName: string;
  assignedAgent: string;
  resultData: Prisma.JsonValue;
  markdownReport: string;
}

@Injectable()
export class RefinementService {
  private readonly logger = new Logger(RefinementService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get all available completed sections/tasks that can be refined
   * @param researchProjectId Research project ID
   * @returns List of available sections with their details
   */
  async getAvailableSections(researchProjectId: string): Promise<
    Array<{
      taskName: string;
      taskId: string;
      assignedAgent: string;
      completedAt: Date | null;
    }>
  > {
    this.logger.log(
      `Retrieving available sections for research project: ${researchProjectId}`
    );

    const tasks = await this.prisma.researchTask.findMany({
      where: {
        researchProjectId,
        status: 'completed',
      },
      select: {
        id: true,
        taskId: true,
        taskName: true,
        assignedAgent: true,
        completedAt: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Deduplicate by taskName, keeping the most recent
    const taskMap = new Map<
      string,
      {
        taskName: string;
        taskId: string;
        assignedAgent: string;
        completedAt: Date | null;
      }
    >();

    for (const task of tasks) {
      if (
        !taskMap.has(task.taskName) ||
        (task.completedAt &&
          (!taskMap.get(task.taskName)?.completedAt ||
            task.completedAt > taskMap.get(task.taskName)!.completedAt!))
      ) {
        taskMap.set(task.taskName, {
          taskName: task.taskName,
          taskId: task.taskId,
          assignedAgent: task.assignedAgent,
          completedAt: task.completedAt,
        });
      }
    }

    const availableSections = Array.from(taskMap.values());
    this.logger.log(
      `Found ${availableSections.length} available sections for refinement`
    );
    return availableSections;
  }

  /**
   * Identify affected agents/tasks for the requested sections
   * @param sections Section names to refine
   * @param researchProjectId Research project ID
   * @returns List of affected tasks with their agent assignments
   */
  async identifyAffectedTasks(
    sections: string[],
    researchProjectId: string
  ): Promise<AffectedTask[]> {
    this.logger.log(
      `Identifying affected tasks for sections: ${sections.join(', ')}`
    );

    // Find tasks that match the requested section names
    // Note: We match by task_name which corresponds to section names in the report
    const tasks = await this.prisma.researchTask.findMany({
      where: {
        researchProjectId,
        taskName: {
          in: sections,
        },
        status: 'completed', // Only consider completed tasks
      },
      select: {
        id: true,
        taskId: true,
        taskName: true,
        assignedAgent: true,
      },
      orderBy: {
        createdAt: 'desc', // Get most recent if duplicates exist
      },
    });

    if (tasks.length === 0) {
      // Get available sections to provide helpful error message
      const availableSections =
        await this.getAvailableSections(researchProjectId);
      const availableSectionNames = availableSections.map(s => s.taskName);

      throw new NotFoundException(
        `No completed tasks found for sections: ${sections.join(', ')}. ` +
          `Available sections for refinement: ${availableSectionNames.length > 0 ? availableSectionNames.join(', ') : 'None'}. ` +
          `Please ensure the section names match exactly and are completed.`
      );
    }

    // Check if all requested sections were found
    const foundSections = new Set(tasks.map(t => t.taskName));
    const missingSections = sections.filter(s => !foundSections.has(s));

    if (missingSections.length > 0) {
      // Get available sections to provide helpful error message
      const availableSections =
        await this.getAvailableSections(researchProjectId);
      const availableSectionNames = availableSections.map(s => s.taskName);

      this.logger.warn(
        `Some sections not found: ${missingSections.join(', ')}`
      );
      throw new NotFoundException(
        `Sections not found: ${missingSections.join(', ')}. ` +
          `Available sections for refinement: ${availableSectionNames.length > 0 ? availableSectionNames.join(', ') : 'None'}. ` +
          `Please ensure the section names match exactly.`
      );
    }

    const affectedTasks: AffectedTask[] = tasks.map(task => ({
      taskId: task.taskId,
      taskName: task.taskName,
      assignedAgent: task.assignedAgent,
      originalTaskId: task.id,
    }));

    this.logger.log(
      `Found ${affectedTasks.length} affected tasks for refinement`
    );
    return affectedTasks;
  }

  /**
   * Get cached tasks (unchanged sections) that can be reused
   * @param researchProjectId Research project ID
   * @param excludeTaskIds Task IDs to exclude (these are being refined)
   * @returns List of cached tasks
   */
  async getCachedTasks(
    researchProjectId: string,
    excludeTaskIds: string[]
  ): Promise<CachedTask[]> {
    this.logger.log(
      `Retrieving cached tasks, excluding ${excludeTaskIds.length} tasks`
    );

    const cachedTasks = await this.prisma.researchTask.findMany({
      where: {
        researchProjectId,
        status: 'completed',
        id: {
          notIn: excludeTaskIds,
        },
      },
      select: {
        id: true,
        taskId: true,
        taskName: true,
        assignedAgent: true,
        resultData: true,
        markdownReport: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Deduplicate by taskName. The query is ordered createdAt-desc, so the
    // FIRST occurrence of each name is the most recent — keep it. (A previous
    // version compared random-UUID `id`s lexically, which could keep an older
    // task and reuse stale cached content during refinement.)
    const taskMap = new Map<string, CachedTask>();
    for (const task of cachedTasks) {
      if (!taskMap.has(task.taskName)) {
        taskMap.set(task.taskName, {
          id: task.id,
          taskId: task.taskId,
          taskName: task.taskName,
          assignedAgent: task.assignedAgent,
          resultData: task.resultData,
          markdownReport: task.markdownReport || '',
        });
      }
    }

    const uniqueCachedTasks = Array.from(taskMap.values());
    this.logger.log(
      `Retrieved ${uniqueCachedTasks.length} unique cached tasks`
    );
    return uniqueCachedTasks;
  }
}
