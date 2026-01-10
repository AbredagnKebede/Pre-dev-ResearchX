import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import {
  ResearchProjectData,
  TaskData,
} from '../types/integration-ai.types';

/**
 * Repository for loading research project and task data
 * Separates data access concerns from business logic
 */
@Injectable()
export class ResearchDataRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Load research project data by ID
   */
  async loadProjectData(researchProjectId: string): Promise<ResearchProjectData> {
    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      select: {
        id: true,
        title: true,
        description: true,
        industry: true,
        targetLocations: true,
        constraints: true,
        budgetRange: true,
        timelineGoal: true,
      },
    });

    if (!project) {
      throw new Error(`Research project not found: ${researchProjectId}`);
    }

    return {
      id: project.id,
      title: project.title,
      description: project.description,
      industry: project.industry,
      targetLocations: project.targetLocations,
      constraints: project.constraints,
      budgetRange: project.budgetRange,
      timelineGoal: project.timelineGoal,
    };
  }

  /**
   * Load all completed tasks for a research project
   */
  async loadCompletedTasks(researchProjectId: string): Promise<TaskData[]> {
    const tasks = await this.prisma.researchTask.findMany({
      where: {
        researchProjectId,
        status: 'completed',
      },
      orderBy: {
        taskId: 'asc',
      },
      select: {
        id: true,
        taskId: true,
        taskName: true,
        assignedAgent: true,
        resultData: true,
        markdownReport: true,
      },
    });

    return tasks.map((task) => ({
      id: task.id,
      taskId: task.taskId,
      taskName: task.taskName,
      assignedAgent: task.assignedAgent,
      resultData: task.resultData as Record<string, unknown>,
      markdownReport: task.markdownReport,
    }));
  }

  /**
   * Load research project and all completed tasks
   */
  async loadResearchData(researchProjectId: string): Promise<{
    projectData: ResearchProjectData;
    tasksData: TaskData[];
  }> {
    const [projectData, tasksData] = await Promise.all([
      this.loadProjectData(researchProjectId),
      this.loadCompletedTasks(researchProjectId),
    ]);

    return { projectData, tasksData };
  }

  /**
   * Combine updated tasks with cached tasks
   * Updated tasks take precedence over cached tasks
   */
  combineTasks(updatedTasks: TaskData[], cachedTasks: TaskData[]): TaskData[] {
    const taskMap = new Map<string, TaskData>();

    // First, add cached tasks
    for (const task of cachedTasks) {
      taskMap.set(task.taskName, task);
    }

    // Then, overwrite with updated tasks
    for (const task of updatedTasks) {
      taskMap.set(task.taskName, task);
    }

    // Sort by taskId to maintain consistent order
    return Array.from(taskMap.values()).sort((a, b) => {
      const aNum = parseInt(a.taskId.replace('ST-', '')) || 0;
      const bNum = parseInt(b.taskId.replace('ST-', '')) || 0;
      return aNum - bNum;
    });
  }
}
