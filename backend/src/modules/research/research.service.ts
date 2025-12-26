import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ResearchQueue } from '../../common/queues/research.queue';
import { SubmitResearchDto } from './dto/submit-research.dto';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class ResearchService {
  constructor(
    private prisma: PrismaService,
    private researchQueue: ResearchQueue,
  ) {}

  /**
   * Submit a new research project
   */
  async submitResearch(userId: string, dto: SubmitResearchDto) {
    // Create research project record
    const researchProject = await this.prisma.researchProject.create({
      data: {
        ownerId: userId,
        title: dto.title,
        description: dto.description,
        industry: dto.industry,
        targetLocations: dto.target_locations || [],
        implementationIntent: dto.implementation_intent,
        budgetRange: dto.budget_range,
        timelineGoal: dto.timeline_goal,
        constraints: dto.constraints || [],
        status: 'submitted',
      },
    });

    // Enqueue job to research-submissions queue
    await this.researchQueue.submissionsQueue.add(
      'process-submission',
      {
        job_id: uuidv4(),
        research_project_id: researchProject.id,
      },
      {
        jobId: `submission-${researchProject.id}`,
      },
    );

    return {
      id: researchProject.id,
      title: researchProject.title,
      status: researchProject.status,
      created_at: researchProject.createdAt,
    };
  }

  /**
   * Get list of research projects for a user
   */
  async listResearchProjects(userId: string) {
    const projects = await this.prisma.researchProject.findMany({
      where: {
        ownerId: userId,
      },
      select: {
        id: true,
        title: true,
        status: true,
        createdAt: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return projects.map((project) => ({
      id: project.id,
      title: project.title,
      status: project.status,
      created_at: project.createdAt,
    }));
  }

  /**
   * Get research project by ID
   */
  async getResearchById(researchId: string, userId: string) {
    const project = await this.prisma.researchProject.findFirst({
      where: {
        id: researchId,
        ownerId: userId, // Ensure user owns the project
      },
      include: {
        reportVersions: {
          where: {
            status: 'ready',
          },
          orderBy: {
            versionNumber: 'desc',
          },
          take: 1,
          include: {
            mrpPdfAttachment: true,
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    return project;
  }

  /**
   * Get research project status
   */
  async getResearchStatus(researchId: string, userId: string) {
    const project = await this.prisma.researchProject.findFirst({
      where: {
        id: researchId,
        ownerId: userId,
      },
      include: {
        researchTasks: {
          select: {
            status: true,
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    const totalTasks = project.researchTasks.length;
    const completedTasks = project.researchTasks.filter((t) => t.status === 'completed').length;
    const progress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    return {
      research_id: project.id,
      status: project.status,
      progress,
      current_stage: this.getCurrentStage(project.status, project.researchTasks),
    };
  }

  private getCurrentStage(status: string, tasks: Array<{ status: string }>): string {
    if (status === 'submitted') return 'Queued';
    if (status === 'processing') {
      const hasCompletedTasks = tasks.some((t) => t.status === 'completed');
      return hasCompletedTasks ? 'Processing Tasks' : 'Initializing';
    }
    if (status === 'completed') return 'Completed';
    if (status === 'failed') return 'Failed';
    return 'Unknown';
  }
}

