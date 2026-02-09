import { PrismaClient } from '@prisma/client';
import IORedis from 'ioredis';

type ProgressSnapshot = {
  progress: number;
  currentStage: string;
  completedSections: string[];
};

function getCurrentStage(status: string, tasks: Array<{ status: string }>): string {
  if (status === 'submitted') return 'Queued';
  if (status === 'processing') {
    const hasCompletedTasks = tasks.some((task) => task.status === 'completed');
    return hasCompletedTasks ? 'Processing Tasks' : 'Initializing';
  }
  if (status === 'completed') return 'Completed';
  if (status === 'failed') return 'Failed';
  return 'Processing';
}

async function buildProgressSnapshot(
  prisma: PrismaClient,
  researchProjectId: string,
): Promise<ProgressSnapshot | null> {
  const project = await prisma.researchProject.findUnique({
    where: { id: researchProjectId },
    include: {
      researchTasks: {
        select: { status: true, taskName: true },
      },
    },
  });

  if (!project) return null;

  const totalTasks = project.researchTasks.length;
  const completedTasks = project.researchTasks.filter((task) => task.status === 'completed');
  const progress = totalTasks > 0 ? Math.round((completedTasks.length / totalTasks) * 100) : 0;
  const currentStage = getCurrentStage(project.status, project.researchTasks);
  const completedSections = completedTasks.map((task) => task.taskName);

  return {
    progress,
    currentStage,
    completedSections,
  };
}

export async function publishProgressUpdate(
  prisma: PrismaClient,
  redis: IORedis,
  researchProjectId: string,
): Promise<void> {
  const snapshot = await buildProgressSnapshot(prisma, researchProjectId);
  if (!snapshot) return;

  await redis.publish(
    `progress:${researchProjectId}`,
    JSON.stringify({
      type: 'progress_update',
      research_id: researchProjectId,
      data: {
        progress: snapshot.progress,
        current_stage: snapshot.currentStage,
        completed_sections: snapshot.completedSections,
      },
      timestamp: new Date().toISOString(),
    }),
  );
}
