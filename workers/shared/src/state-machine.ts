import { PrismaClient, Prisma } from '@prisma/client';

// ---------------------------------------------------------------------------
// Canonical transition maps — single source of truth for status lifecycle
// ---------------------------------------------------------------------------

const PROJECT_TRANSITIONS: Record<string, string[]> = {
  submitted: ['queued', 'processing', 'failed'],
  queued: ['processing', 'failed'],
  processing: ['completed', 'failed'],
  completed: ['refining'],
  refining: ['completed', 'failed'],
  failed: ['processing', 'queued'],
};

const TASK_TRANSITIONS: Record<string, string[]> = {
  pending: ['processing'],
  processing: ['completed', 'failed', 'pending'],
  failed: ['pending'],
};

const REPORT_VERSION_TRANSITIONS: Record<string, string[]> = {
  generating: ['ready', 'failed'],
  failed: ['generating'],
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TransitionResult {
  transitioned: boolean;
}

export class IllegalTransitionError extends Error {
  constructor(
    public readonly entityType: string,
    public readonly fromStatuses: string[],
    public readonly toStatus: string,
    public readonly allowedTargets: string[],
  ) {
    super(
      `Illegal ${entityType} transition: [${fromStatuses.join(', ')}] → ${toStatus}. ` +
      `Allowed targets: [${allowedTargets.join(', ')}]`,
    );
    this.name = 'IllegalTransitionError';
  }
}

export class StaleStateError extends Error {
  constructor(
    public readonly entityType: string,
    public readonly entityId: string,
    public readonly expectedStatuses: string[],
    public readonly targetStatus: string,
  ) {
    super(
      `Stale ${entityType} state: entity ${entityId} was not in expected status ` +
      `[${expectedStatuses.join(', ')}] when attempting transition to '${targetStatus}'. ` +
      `Another process likely already transitioned it.`,
    );
    this.name = 'StaleStateError';
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validateTransition(
  transitions: Record<string, string[]>,
  entityType: string,
  fromStatuses: string[],
  toStatus: string,
): void {
  for (const from of fromStatuses) {
    const allowed = transitions[from];
    if (!allowed || !allowed.includes(toStatus)) {
      throw new IllegalTransitionError(
        entityType,
        [from],
        toStatus,
        allowed ?? [],
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Project transitions
// ---------------------------------------------------------------------------

export async function transitionProject(
  prisma: PrismaClient,
  projectId: string,
  fromStatus: string | string[],
  toStatus: string,
  additionalData?: {
    completedAt?: Date;
    updatedAt?: Date;
  },
): Promise<TransitionResult> {
  const fromStatuses = Array.isArray(fromStatus) ? fromStatus : [fromStatus];
  validateTransition(PROJECT_TRANSITIONS, 'project', fromStatuses, toStatus);

  const result = await prisma.researchProject.updateMany({
    where: {
      id: projectId,
      status: { in: fromStatuses },
    },
    data: {
      status: toStatus,
      updatedAt: new Date(),
      ...additionalData,
    },
  });

  return { transitioned: result.count > 0 };
}

// ---------------------------------------------------------------------------
// Task transitions
// ---------------------------------------------------------------------------

export async function transitionTask(
  prisma: PrismaClient,
  taskId: string,
  fromStatus: string | string[],
  toStatus: string,
  additionalData?: {
    startedAt?: Date;
    completedAt?: Date;
    executionTimeMs?: number;
    resultData?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
    markdownReport?: string | null;
    errorMessage?: string | null;
  },
): Promise<TransitionResult> {
  const fromStatuses = Array.isArray(fromStatus) ? fromStatus : [fromStatus];
  validateTransition(TASK_TRANSITIONS, 'task', fromStatuses, toStatus);

  const result = await prisma.researchTask.updateMany({
    where: {
      id: taskId,
      status: { in: fromStatuses },
    },
    data: {
      status: toStatus,
      ...additionalData,
    },
  });

  return { transitioned: result.count > 0 };
}

// ---------------------------------------------------------------------------
// Report version transitions
// ---------------------------------------------------------------------------

export async function transitionReportVersion(
  prisma: PrismaClient,
  reportVersionId: string,
  fromStatus: string | string[],
  toStatus: string,
): Promise<TransitionResult> {
  const fromStatuses = Array.isArray(fromStatus) ? fromStatus : [fromStatus];
  validateTransition(REPORT_VERSION_TRANSITIONS, 'reportVersion', fromStatuses, toStatus);

  const result = await prisma.reportVersion.updateMany({
    where: {
      id: reportVersionId,
      status: { in: fromStatuses },
    },
    data: {
      status: toStatus,
    },
  });

  return { transitioned: result.count > 0 };
}

// ---------------------------------------------------------------------------
// Utility: check if a transition is legal without executing it
// ---------------------------------------------------------------------------

export function isLegalProjectTransition(from: string, to: string): boolean {
  return PROJECT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isLegalTaskTransition(from: string, to: string): boolean {
  return TASK_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isLegalReportVersionTransition(from: string, to: string): boolean {
  return REPORT_VERSION_TRANSITIONS[from]?.includes(to) ?? false;
}

// ---------------------------------------------------------------------------
// Exports for testing and external reference
// ---------------------------------------------------------------------------

export const TRANSITIONS = {
  project: PROJECT_TRANSITIONS,
  task: TASK_TRANSITIONS,
  reportVersion: REPORT_VERSION_TRANSITIONS,
} as const;
