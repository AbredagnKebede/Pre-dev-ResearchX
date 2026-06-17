import { Prisma, PrismaClient } from '@prisma/client';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { Job } from 'bullmq';

import {
  deletePineconeVectorsByProject,
  deleteS3Keys,
  getPineconeVectorIdsForProject,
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
  basic: 180,
  premium: 730,
};

const HARD_DELETE_DELAY_MS = 30 * 24 * 60 * 60 * 1000;
const prisma = new PrismaClient();
const logger = createLogger('retention-worker');

/**
 * Disconnect the processor's Prisma client on shutdown. This client is created
 * at module load (not via the shared worker dependencies), so the worker's
 * graceful-shutdown path must close it explicitly or the connection leaks.
 */
export async function closeRetentionResources(): Promise<void> {
  await prisma.$disconnect();
}

type CleanupSubjectType = 'user' | 'project';
type CleanupPhase =
  | 'queued'
  | 'soft_deleted'
  | 'hard_delete_started'
  | 'artifacts_planned'
  | 's3_deleted'
  | 'vectors_deleted'
  | 'db_deleted'
  | 'completed'
  | 'skipped'
  | 'failed'
  | 'quarantined';

type CleanupRunInput = {
  jobId?: string;
  mode: RetentionMode;
  subjectType: CleanupSubjectType;
  subjectId: string;
  metadata?: Prisma.InputJsonValue;
};

function isTier(value: unknown): value is SupportedTier {
  return value === 'free' || value === 'basic' || value === 'premium';
}

function isNotFoundError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  );
}

function cleanupRunKey(input: CleanupRunInput): string {
  return [
    input.jobId ?? `${input.mode}:${input.subjectType}:${input.subjectId}`,
    input.mode,
    input.subjectType,
    input.subjectId,
  ].join(':');
}

function serializeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

async function startCleanupRun(input: CleanupRunInput): Promise<string> {
  const idempotencyKey = cleanupRunKey(input);
  await prisma.retentionCleanupRun.upsert({
    where: { idempotencyKey },
    create: {
      idempotencyKey,
      jobId: input.jobId,
      mode: input.mode,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      status: 'running',
      phase: 'queued',
      attemptsMade: 1,
      metadata: input.metadata ?? Prisma.DbNull,
      startedAt: new Date(),
    },
    update: {
      status: 'running',
      phase: 'queued',
      attemptsMade: { increment: 1 },
      lastError: null,
      metadata: input.metadata ?? undefined,
      startedAt: new Date(),
      completedAt: null,
    },
  });
  metrics.increment('retention_cleanup_started_total', {
    mode: input.mode,
    subject_type: input.subjectType,
  });
  return idempotencyKey;
}

async function updateCleanupRun(
  idempotencyKey: string,
  phase: CleanupPhase,
  data: Omit<Prisma.RetentionCleanupRunUpdateInput, 'phase'>,
): Promise<void> {
  await prisma.retentionCleanupRun.update({
    where: { idempotencyKey },
    data: {
      ...data,
      phase,
    },
  });
}

async function completeCleanupRun(
  idempotencyKey: string,
  phase: CleanupPhase,
  data: Omit<Prisma.RetentionCleanupRunUpdateInput, 'phase' | 'status' | 'completedAt'> = {},
): Promise<void> {
  await prisma.retentionCleanupRun.update({
    where: { idempotencyKey },
    data: {
      ...data,
      status: phase === 'skipped' ? 'skipped' : 'completed',
      phase,
      completedAt: new Date(),
      lastError: null,
    },
  });
}

async function failCleanupRun(
  idempotencyKey: string,
  error: unknown,
  phase: CleanupPhase,
): Promise<void> {
  await prisma.retentionCleanupRun.update({
    where: { idempotencyKey },
    data: {
      status: phase === 'quarantined' ? 'quarantined' : 'failed',
      phase,
      lastError: serializeError(error),
      nextRetryAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });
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

async function deleteProjectWithArtifacts(
  projectId: string,
  input: {
    jobId?: string;
    mode: RetentionMode;
    requestedBy?: string;
  },
): Promise<{
  deletedProject: boolean;
  s3KeysDeleted: number;
  vectorsDeleted: number;
}> {
  const runKey = await startCleanupRun({
    jobId: input.jobId,
    mode: input.mode,
    subjectType: 'project',
    subjectId: projectId,
    metadata: input.requestedBy ? { requested_by: input.requestedBy } : undefined,
  });
  let s3KeysDeleted = 0;
  let vectorsDeleted = 0;
  let failurePhase: CleanupPhase = 'quarantined';

  try {
    const s3Keys = await getS3KeysForProject(prisma, projectId);
    const vectorIds = await getPineconeVectorIdsForProject(prisma, projectId);
    await updateCleanupRun(runKey, 'artifacts_planned', {
      s3KeysPlanned: s3Keys,
      vectorsPlanned: vectorIds,
    });

    s3KeysDeleted = await deleteS3Keys(s3Keys);
    await updateCleanupRun(runKey, 's3_deleted', {
      s3KeysDeleted,
    });

    vectorsDeleted = await deletePineconeVectorsByProject(prisma, projectId);
    await updateCleanupRun(runKey, 'vectors_deleted', {
      vectorsDeleted,
    });

    failurePhase = 'failed';
    await prisma.researchProject.delete({
      where: { id: projectId },
    });
    await completeCleanupRun(runKey, 'completed', {
      s3KeysDeleted,
      vectorsDeleted,
    });
    metrics.increment('retention_cleanup_completed_total', {
      mode: input.mode,
      subject_type: 'project',
    });
    metrics.increment('retention_s3_keys_deleted_total', { mode: input.mode }, s3KeysDeleted);
    metrics.increment('retention_vectors_deleted_total', { mode: input.mode }, vectorsDeleted);
    metrics.increment('retention_db_rows_deleted_total', {
      mode: input.mode,
      subject_type: 'project',
    });
    return { deletedProject: true, s3KeysDeleted, vectorsDeleted };
  } catch (error) {
    if (isNotFoundError(error)) {
      await completeCleanupRun(runKey, 'skipped', {
        s3KeysDeleted,
        vectorsDeleted,
        metadata: { reason: 'project_not_found' },
      });
      return { deletedProject: false, s3KeysDeleted, vectorsDeleted };
    }

    await failCleanupRun(runKey, error, failurePhase);
    metrics.increment('retention_cleanup_failed_total', {
      mode: input.mode,
      subject_type: 'project',
    });
    logger.error('Project retention cleanup failed', {
      researchProjectId: projectId,
      jobId: input.jobId,
      error: error instanceof Error ? error : new Error(String(error)),
    });
    throw error;
  }
}

export async function processUserDeletion(
  jobData: UserRetentionJobData,
): Promise<RetentionResult> {
  const runKey = await startCleanupRun({
    jobId: jobData.job_id,
    mode: 'user',
    subjectType: 'user',
    subjectId: jobData.user_id,
    metadata: { hard_delete: jobData.hard_delete },
  });

  const user = await prisma.user.findUnique({
    where: { id: jobData.user_id },
    select: { id: true, status: true, deletedAt: true },
  });

  if (!user) {
    await completeCleanupRun(runKey, 'skipped', {
      metadata: { reason: 'user_not_found', hard_delete: jobData.hard_delete },
    });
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

    await completeCleanupRun(runKey, 'soft_deleted');
    metrics.increment('retention_cleanup_completed_total', {
      mode: 'user',
      subject_type: 'user',
      hard_delete: false,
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
    await completeCleanupRun(runKey, 'skipped', {
      metadata: { reason: 'user_not_hard_delete_eligible', hard_delete: true },
    });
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

  try {
    await updateCleanupRun(runKey, 'hard_delete_started', {
      metadata: { project_count: projects.length, hard_delete: true },
    });

    for (const project of projects) {
      const projectResult = await deleteProjectWithArtifacts(project.id, {
        jobId: jobData.job_id,
        mode: 'user',
      });
      if (projectResult.deletedProject) {
        projectsDeleted += 1;
      }
      s3KeysDeleted += projectResult.s3KeysDeleted;
      vectorsDeleted += projectResult.vectorsDeleted;
    }

    await prisma.teamMember.updateMany({
      where: { invitedBy: user.id },
      data: { invitedBy: null },
    });
    await prisma.user.delete({
      where: { id: user.id },
    });
    await completeCleanupRun(runKey, 'completed', {
      s3KeysDeleted,
      vectorsDeleted,
      metadata: { projects_deleted: projectsDeleted, hard_delete: true },
    });
    metrics.increment('retention_cleanup_completed_total', {
      mode: 'user',
      subject_type: 'user',
      hard_delete: true,
    });
    metrics.increment('retention_db_rows_deleted_total', {
      mode: 'user',
      subject_type: 'user',
    });
  } catch (error) {
    if (isNotFoundError(error)) {
      await completeCleanupRun(runKey, 'skipped', {
        s3KeysDeleted,
        vectorsDeleted,
        metadata: { reason: 'user_not_found_after_projects', hard_delete: true },
      });
    } else {
      await failCleanupRun(runKey, error, 'failed');
      metrics.increment('retention_cleanup_failed_total', {
        mode: 'user',
        subject_type: 'user',
      });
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
      const projectResult = await deleteProjectWithArtifacts(projectId, {
        jobId: jobData.job_id,
        mode: 'batch',
      });
      if (projectResult.deletedProject) {
        projectsDeleted += 1;
        deletedProjectIds.push(projectId);
      }
      s3KeysDeleted += projectResult.s3KeysDeleted;
      vectorsDeleted += projectResult.vectorsDeleted;
    } catch (error) {
      logger.error('Batch retention cleanup failed for project', {
        researchProjectId: projectId,
        jobId: jobData.job_id,
        tier: jobData.tier,
        error: error instanceof Error ? error : new Error(String(error)),
      });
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
  const projectResult = await deleteProjectWithArtifacts(jobData.research_project_id, {
    jobId: jobData.job_id,
    mode: 'project',
    requestedBy: jobData.requested_by,
  });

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
