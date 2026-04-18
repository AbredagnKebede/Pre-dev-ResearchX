import { Job } from 'bullmq';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  deletePineconeVectorsByProject,
  deleteS3Keys,
  getS3KeysForProject,
} from '../services/artifact-cleanup.service';

type RetentionMode = 'user' | 'batch' | 'project';
type SupportedTier = 'free' | 'basic' | 'premium';

type BaseRetentionJobData = {
  job_id?: string;
  mode: RetentionMode;
};

type UserRetentionJobData = BaseRetentionJobData & {
  mode: 'user';
  user_id: string;
  hard_delete: boolean;
};

type BatchRetentionJobData = BaseRetentionJobData & {
  mode: 'batch';
  tier: SupportedTier;
  batch_size?: number;
  dry_run?: boolean;
};

type ProjectRetentionJobData = BaseRetentionJobData & {
  mode: 'project';
  research_project_id: string;
  requested_by?: string;
};

export type RetentionCleanupJobData =
  | UserRetentionJobData
  | BatchRetentionJobData
  | ProjectRetentionJobData;

export type RetentionResult =
  | {
      mode: 'user';
      user_id: string;
      soft_delete?: boolean;
      hard_delete?: boolean;
      skipped?: boolean;
      reason?: string;
      projectsDeleted: number;
      s3KeysDeleted: number;
      vectorsDeleted: number;
    }
  | {
      mode: 'batch';
      tier: SupportedTier;
      dry_run: boolean;
      count?: number;
      projectIds?: string[];
      projectsDeleted: number;
      s3KeysDeleted: number;
      vectorsDeleted: number;
      batchProcessed: number;
      failedProjectIds: string[];
    }
  | {
      mode: 'project';
      research_project_id: string;
      requested_by?: string;
      deletedProject: boolean;
      skipped?: boolean;
      reason?: string;
      s3KeysDeleted: number;
      vectorsDeleted: number;
    };

const RETENTION_DAYS: Record<SupportedTier, number> = {
  free: 7,
  basic: 182,
  premium: 730,
};

const HARD_DELETE_DELAY_MS = 30 * 24 * 60 * 60 * 1000;
const prisma = new PrismaClient();

function isTier(value: unknown): value is SupportedTier {
  return value === 'free' || value === 'basic' || value === 'premium';
}

function isNotFoundError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  );
}

function parseRetentionJobData(job: Job): RetentionCleanupJobData {
  const data = job.data as Record<string, unknown>;

  if (data.mode !== 'user' && data.mode !== 'batch' && data.mode !== 'project') {
    throw new Error('Invalid retention job mode');
  }

  if (data.mode === 'user') {
    const userId = data.user_id;
    const hardDelete = data.hard_delete;
    const jobId = data.job_id;

    if (typeof userId !== 'string' || userId.trim().length === 0) {
      throw new Error('Invalid retention user job payload: user_id is required');
    }
    if (typeof hardDelete !== 'boolean') {
      throw new Error('Invalid retention user job payload: hard_delete must be boolean');
    }

    return {
      mode: 'user',
      job_id: typeof jobId === 'string' ? jobId : undefined,
      user_id: userId,
      hard_delete: hardDelete,
    };
  }

  if (data.mode === 'project') {
    const researchProjectId = data.research_project_id;
    const requestedBy = data.requested_by;
    const jobId = data.job_id;

    if (typeof researchProjectId !== 'string' || researchProjectId.trim().length === 0) {
      throw new Error(
        'Invalid retention project job payload: research_project_id is required',
      );
    }
    if (typeof requestedBy !== 'undefined' && typeof requestedBy !== 'string') {
      throw new Error('Invalid retention project job payload: requested_by must be string');
    }

    return {
      mode: 'project',
      job_id: typeof jobId === 'string' ? jobId : undefined,
      research_project_id: researchProjectId,
      requested_by: typeof requestedBy === 'string' ? requestedBy : undefined,
    };
  }

  const tier = data.tier;
  const batchSize = data.batch_size;
  const dryRun = data.dry_run;
  const jobId = data.job_id;

  if (!isTier(tier)) {
    throw new Error('Invalid retention batch job payload: tier must be free, basic, or premium');
  }

  const parsedBatchSize = typeof batchSize === 'number' ? batchSize : 100;
  if (!Number.isInteger(parsedBatchSize) || parsedBatchSize <= 0) {
    throw new Error('Invalid retention batch job payload: batch_size must be a positive integer');
  }
  if (typeof dryRun !== 'undefined' && typeof dryRun !== 'boolean') {
    throw new Error('Invalid retention batch job payload: dry_run must be boolean');
  }

  return {
    mode: 'batch',
    job_id: typeof jobId === 'string' ? jobId : undefined,
    tier,
    batch_size: parsedBatchSize,
    dry_run: dryRun ?? false,
  };
}

async function deleteProjectWithArtifacts(projectId: string): Promise<{
  deletedProject: boolean;
  s3KeysDeleted: number;
  vectorsDeleted: number;
}> {
  let s3KeysDeleted = 0;
  let vectorsDeleted = 0;

  try {
    const s3Keys = await getS3KeysForProject(prisma, projectId);
    s3KeysDeleted = await deleteS3Keys(s3Keys);
  } catch (error) {
    console.error(`[Retention Cleanup] S3 cleanup failed for project ${projectId}:`, error);
  }

  try {
    vectorsDeleted = await deletePineconeVectorsByProject(prisma, projectId);
  } catch (error) {
    console.error(`[Retention Cleanup] Pinecone cleanup failed for project ${projectId}:`, error);
  }

  try {
    await prisma.researchProject.delete({
      where: { id: projectId },
    });
    return { deletedProject: true, s3KeysDeleted, vectorsDeleted };
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
    return { deletedProject: false, s3KeysDeleted, vectorsDeleted };
  }
}

export async function processUserDeletion(
  jobData: UserRetentionJobData,
): Promise<RetentionResult> {
  const user = await prisma.user.findUnique({
    where: { id: jobData.user_id },
    select: { id: true, status: true, deletedAt: true },
  });

  if (!user) {
    return {
      mode: 'user',
      user_id: jobData.user_id,
      hard_delete: jobData.hard_delete,
      skipped: true,
      reason: 'user_not_found',
      projectsDeleted: 0,
      s3KeysDeleted: 0,
      vectorsDeleted: 0,
    };
  }

  if (!jobData.hard_delete) {
    const now = new Date();
    const anonymizedEmail = `deleted_${user.id}@deleted.local`;

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          status: 'deleted',
          deletedAt: user.deletedAt ?? now,
          email: anonymizedEmail,
          firstName: 'Deleted User',
          lastName: null,
          passwordHash: null,
        },
      });

      await tx.refreshToken.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });
    });

    return {
      mode: 'user',
      user_id: user.id,
      soft_delete: true,
      projectsDeleted: 0,
      s3KeysDeleted: 0,
      vectorsDeleted: 0,
    };
  }

  const now = Date.now();
  const deletedAtMs = user.deletedAt?.getTime() ?? 0;
  if (user.status !== 'deleted' || !user.deletedAt || now - deletedAtMs < HARD_DELETE_DELAY_MS) {
    return {
      mode: 'user',
      user_id: user.id,
      hard_delete: true,
      skipped: true,
      reason: 'user_not_hard_delete_eligible',
      projectsDeleted: 0,
      s3KeysDeleted: 0,
      vectorsDeleted: 0,
    };
  }

  const projects = await prisma.researchProject.findMany({
    where: { ownerId: user.id },
    select: { id: true },
  });

  let projectsDeleted = 0;
  let s3KeysDeleted = 0;
  let vectorsDeleted = 0;

  for (const project of projects) {
    const projectResult = await deleteProjectWithArtifacts(project.id);
    if (projectResult.deletedProject) {
      projectsDeleted += 1;
    }
    s3KeysDeleted += projectResult.s3KeysDeleted;
    vectorsDeleted += projectResult.vectorsDeleted;
  }

  try {
    await prisma.user.delete({
      where: { id: user.id },
    });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
  }

  return {
    mode: 'user',
    user_id: user.id,
    hard_delete: true,
    projectsDeleted,
    s3KeysDeleted,
    vectorsDeleted,
  };
}

export async function processBatchCleanup(
  jobData: BatchRetentionJobData,
): Promise<RetentionResult> {
  const retentionDays = RETENTION_DAYS[jobData.tier];
  const batchSize = jobData.batch_size ?? 100;
  const dryRun = jobData.dry_run ?? false;

  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const tierWhere: Prisma.ResearchProjectWhereInput =
    jobData.tier === 'free'
      ? {
          OR: [
            {
              owner: {
                subscriptions: {
                  some: {
                    status: 'active',
                    tier: 'free',
                  },
                },
              },
            },
            {
              owner: {
                subscriptions: {
                  none: {
                    status: 'active',
                  },
                },
              },
            },
          ],
        }
      : {
          owner: {
            subscriptions: {
              some: {
                status: 'active',
                tier: jobData.tier,
              },
            },
          },
        };

  const projects = await prisma.researchProject.findMany({
    where: {
      createdAt: { lt: cutoff },
      ...tierWhere,
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: batchSize,
  });

  const projectIds = projects.map((project) => project.id);

  if (dryRun) {
    return {
      mode: 'batch',
      tier: jobData.tier,
      dry_run: true,
      count: projectIds.length,
      projectIds,
      projectsDeleted: 0,
      s3KeysDeleted: 0,
      vectorsDeleted: 0,
      batchProcessed: 0,
      failedProjectIds: [],
    };
  }

  let projectsDeleted = 0;
  let s3KeysDeleted = 0;
  let vectorsDeleted = 0;
  const deletedProjectIds: string[] = [];
  const failedProjectIds: string[] = [];

  for (const projectId of projectIds) {
    try {
      const projectResult = await deleteProjectWithArtifacts(projectId);
      if (projectResult.deletedProject) {
        projectsDeleted += 1;
        deletedProjectIds.push(projectId);
      }
      s3KeysDeleted += projectResult.s3KeysDeleted;
      vectorsDeleted += projectResult.vectorsDeleted;
    } catch (error) {
      console.error(`[Retention Cleanup] Batch cleanup failed for project ${projectId}:`, error);
      failedProjectIds.push(projectId);
    }
  }

  return {
    mode: 'batch',
    tier: jobData.tier,
    dry_run: false,
    projectsDeleted,
    s3KeysDeleted,
    vectorsDeleted,
    batchProcessed: projectIds.length,
    projectIds: deletedProjectIds,
    failedProjectIds,
  };
}

export async function processProjectCleanup(
  jobData: ProjectRetentionJobData,
): Promise<RetentionResult> {
  const projectResult = await deleteProjectWithArtifacts(jobData.research_project_id);

  if (!projectResult.deletedProject) {
    return {
      mode: 'project',
      research_project_id: jobData.research_project_id,
      requested_by: jobData.requested_by,
      deletedProject: false,
      skipped: true,
      reason: 'project_not_found',
      s3KeysDeleted: projectResult.s3KeysDeleted,
      vectorsDeleted: projectResult.vectorsDeleted,
    };
  }

  return {
    mode: 'project',
    research_project_id: jobData.research_project_id,
    requested_by: jobData.requested_by,
    deletedProject: true,
    s3KeysDeleted: projectResult.s3KeysDeleted,
    vectorsDeleted: projectResult.vectorsDeleted,
  };
}

export async function processRetentionCleanup(job: Job): Promise<RetentionResult> {
  const parsedData = parseRetentionJobData(job);

  if (parsedData.mode === 'user') {
    return processUserDeletion(parsedData);
  }

  if (parsedData.mode === 'project') {
    return processProjectCleanup(parsedData);
  }

  return processBatchCleanup(parsedData);
}
