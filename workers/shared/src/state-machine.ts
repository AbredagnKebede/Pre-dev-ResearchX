import { PrismaClient, Prisma } from '@prisma/client';
import { getMaxTaskAttempts } from '@backend/common/retry/task-attempts.config';

// ---------------------------------------------------------------------------
// Canonical transition maps — single source of truth for status lifecycle
// ---------------------------------------------------------------------------

const PROJECT_TRANSITIONS: Record<string, string[]> = {
  submitted: ['queued', 'processing', 'failed'],
  queued: ['processing', 'failed'],
  // processing → synthesizing: synthesis enqueued after all tasks complete
  // processing → completed: legacy path kept for PDF worker backward compat
  processing: ['synthesizing', 'completed', 'failed'],
  // synthesizing → rendering: synthesis processor completed markdown
  synthesizing: ['rendering', 'failed'],
  // rendering → completed: PDF worker finished uploading to S3
  rendering: ['completed', 'failed'],
  completed: ['refining'],
  refining: ['synthesizing', 'completed', 'failed'],
  failed: ['processing', 'queued'],
};

const TASK_TRANSITIONS: Record<string, string[]> = {
  pending: ['processing', 'failed'],   // failed added for max-attempts cap path
  processing: ['completed', 'failed', 'pending'],
  failed: ['pending', 'failed'],       // failed→failed allowed for idempotent cap writes
};

const REPORT_VERSION_TRANSITIONS: Record<string, string[]> = {
  // generating: synthesis is writing markdown content
  generating: ['pdf_pending', 'ready', 'degraded', 'failed'],
  // degraded: markdown exists with explicit quality warnings; PDF may still render.
  degraded: ['ready', 'failed'],
  // pdf_pending: markdown done, PDF job enqueued, waiting for pdf-worker
  pdf_pending: ['ready', 'failed'],
  failed: ['generating'],
};

const WORKFLOW_STEP_TRANSITIONS: Record<string, string[]> = {
  pending: ['processing', 'failed', 'skipped'],
  processing: ['processing', 'completed', 'failed', 'pending'],
  // Failed workflow steps can be explicitly retried until their logical cap.
  failed: ['processing', 'failed'],
  completed: [],
  skipped: [],
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TransitionResult {
  transitioned: boolean;
}

export const WORKFLOW_STEP_TYPES = {
  SUBMISSION: 'submission',
  TASK_EXECUTION: 'task_execution',
  QUALITY_GATE: 'quality_gate',
  SYNTHESIS: 'synthesis',
  PDF: 'pdf',
  EMBEDDINGS: 'embeddings',
} as const;

export type WorkflowStepType = typeof WORKFLOW_STEP_TYPES[keyof typeof WORKFLOW_STEP_TYPES];

export type WorkflowStepClaimResult =
  | { claimed: true; stepId: string; attemptsMade: number }
  | {
      claimed: false;
      reason: 'max_attempts_exceeded' | 'lost_cas' | 'terminal_status';
      stepId?: string;
      attemptsMade?: number;
      status?: string;
    };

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
    startedAt?: Date | null;
    completedAt?: Date | null;
    executionTimeMs?: number;
    resultData?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
    markdownReport?: string | null;
    errorMessage?: string | null;
    safetyMetadata?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
    currentJobId?: string | null;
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
// Stalled-job CAS claim/reclaim — Fix 7.1
// ---------------------------------------------------------------------------

/** How long a task must be stuck in 'processing' before it is considered stale */
const STALE_TASK_LOCK_MS = parseInt(
  process.env.STALE_TASK_LOCK_MS || String(15 * 60 * 1000), // 15 min default
  10,
);

/** Hard cap on total task execution attempts across all BullMQ deliveries */
export const MAX_TASK_ATTEMPTS = parseInt(
  String(getMaxTaskAttempts()),
  10,
);

// Discriminated union: when `claimed === true`, `attemptsMade` is guaranteed
// to be set (see `claimOrReclaimTask` happy path). Callers can therefore use
// `claim.attemptsMade` directly after the `claimed` narrowing without an
// optional-chaining dance, and tsc enforces the contract at compile time.
export type ClaimResult =
  | { claimed: true; attemptsMade: number }
  | {
      claimed: false;
      reason: 'max_attempts_exceeded' | 'lost_cas' | 'terminal_status' | 'not_found';
      attemptsMade?: number;
      status?: string;
    };

/**
 * Atomically claim a task for processing using compare-and-swap on `version`.
 *
 * Handles two scenarios safely:
 *   1. Normal first-delivery: task is `pending` → transition to `processing`.
 *   2. Stalled re-delivery: task is `processing` with a stale `startedAt` or
 *      a different `currentJobId` → reclaim by incrementing `version`.
 *
 * Two concurrent re-deliveries racing: only one wins because both carry the
 * same `observedVersion`; the second UPDATE touches 0 rows.
 *
 * Returns `claimed: false` with a reason when:
 *   - task not found or already completed/failed
 *   - another worker won the CAS race (`lost_cas`)
 *   - the hard attempt cap is already reached (`max_attempts_exceeded`)
 */
export async function claimOrReclaimTask(
  prisma: PrismaClient,
  taskId: string,
  jobId: string,
): Promise<ClaimResult> {
  const task = await prisma.researchTask.findUnique({
    where: { id: taskId },
    select: { status: true, version: true, startedAt: true, currentJobId: true, attemptsMade: true },
  });

  if (!task) return { claimed: false, reason: 'not_found' };
  if (task.status === 'completed' || task.status === 'failed') {
    return { claimed: false, reason: 'terminal_status', status: task.status };
  }

  // Enforce hard cap — prevents poison-task infinite loops
  if (task.attemptsMade >= MAX_TASK_ATTEMPTS) {
    return { claimed: false, reason: 'max_attempts_exceeded', attemptsMade: task.attemptsMade };
  }

  const staleThreshold = new Date(Date.now() - STALE_TASK_LOCK_MS);
  const isReclaimable =
    task.status === 'processing' &&
    (task.currentJobId !== jobId) &&
    (task.startedAt == null || task.startedAt < staleThreshold);

  const isPending = task.status === 'pending';

  if (!isPending && !isReclaimable) {
    // Task is processing but NOT stale yet — another worker still holds the lock
    return { claimed: false, reason: 'lost_cas' };
  }

  // CAS update: WHERE version = observedVersion ensures only one winner
  const updated = await prisma.researchTask.updateMany({
    where: {
      id: taskId,
      status: task.status,
      version: task.version, // optimistic lock
    },
    data: {
      status: 'processing',
      startedAt: new Date(),
      currentJobId: jobId,
      version: { increment: 1 },
      attemptsMade: { increment: 1 },
      errorMessage: null,
    },
  });

  if (updated.count === 0) {
    // Another concurrent re-delivery won the race
    return { claimed: false, reason: 'lost_cas' };
  }

  return { claimed: true, attemptsMade: task.attemptsMade + 1 };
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
// Workflow-step transitions and CAS claims
// ---------------------------------------------------------------------------

type WorkflowStepRecord = {
  id: string;
  status: string;
  attemptsMade: number;
  maxAttempts: number;
  currentJobId: string | null;
  lastHeartbeatAt: Date | null;
  version: number;
};

export interface EnsureWorkflowStepInput {
  researchProjectId: string;
  stepType: WorkflowStepType;
  stepKey: string;
  maxAttempts?: number;
  inputChecksum?: string | null;
  metadata?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
  correlationId?: string;
  phase?: string;
}

export interface WorkflowStepTransitionData {
  currentJobId?: string | null;
  inputChecksum?: string | null;
  outputChecksum?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  metadata?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
  lastHeartbeatAt?: Date | null;
}

const DEFAULT_WORKFLOW_STEP_STALE_MS = parseInt(
  process.env.WORKFLOW_STEP_STALE_MS || String(15 * 60 * 1000),
  10,
);

async function ensureResearchWorkflow(
  prisma: PrismaClient,
  input: {
    researchProjectId: string;
    correlationId?: string;
    phase?: string;
  },
): Promise<{ id: string }> {
  return (prisma as any).researchWorkflow.upsert({
    where: { researchProjectId: input.researchProjectId },
    create: {
      researchProjectId: input.researchProjectId,
      phase: input.phase ?? 'submitted',
      correlationId: input.correlationId,
      totalTasks: 0,
      terminalTasks: 0,
    },
    update: {
      ...(input.phase ? { phase: input.phase } : {}),
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    },
    select: { id: true },
  });
}

export async function ensureWorkflowStep(
  prisma: PrismaClient,
  input: EnsureWorkflowStepInput,
): Promise<WorkflowStepRecord> {
  const workflow = await ensureResearchWorkflow(prisma, input);
  const maxAttempts = input.maxAttempts ?? 1;

  return (prisma as any).workflowStep.upsert({
    where: {
      workflowId_stepType_stepKey: {
        workflowId: workflow.id,
        stepType: input.stepType,
        stepKey: input.stepKey,
      },
    },
    create: {
      workflowId: workflow.id,
      stepType: input.stepType,
      stepKey: input.stepKey,
      status: 'pending',
      maxAttempts,
      inputChecksum: input.inputChecksum ?? undefined,
      metadata: input.metadata,
    },
    update: {
      maxAttempts,
      ...(input.inputChecksum !== undefined ? { inputChecksum: input.inputChecksum } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
    },
    select: {
      id: true,
      status: true,
      attemptsMade: true,
      maxAttempts: true,
      currentJobId: true,
      lastHeartbeatAt: true,
      version: true,
    },
  });
}

export async function ensureWorkflowSteps(
  prisma: PrismaClient,
  inputs: EnsureWorkflowStepInput[],
): Promise<void> {
  for (const input of inputs) {
    await ensureWorkflowStep(prisma, input);
  }
}

export async function claimWorkflowStep(
  prisma: PrismaClient,
  input: EnsureWorkflowStepInput & {
    jobId: string;
    staleAfterMs?: number;
  },
): Promise<WorkflowStepClaimResult> {
  const step = await ensureWorkflowStep(prisma, input);
  if (step.status === 'completed' || step.status === 'skipped') {
    return {
      claimed: false,
      reason: 'terminal_status',
      stepId: step.id,
      status: step.status,
    };
  }

  const maxAttempts = input.maxAttempts ?? step.maxAttempts;
  if (step.attemptsMade >= maxAttempts) {
    return {
      claimed: false,
      reason: 'max_attempts_exceeded',
      stepId: step.id,
      attemptsMade: step.attemptsMade,
      status: step.status,
    };
  }

  const now = new Date();
  const staleCutoff = new Date(
    now.getTime() - (input.staleAfterMs ?? DEFAULT_WORKFLOW_STEP_STALE_MS),
  );
  const isClaimable =
    step.status === 'pending' ||
    step.status === 'failed' ||
    (
      step.status === 'processing' &&
      (!step.lastHeartbeatAt || step.lastHeartbeatAt < staleCutoff)
    );

  if (!isClaimable) {
    return {
      claimed: false,
      reason: 'lost_cas',
      stepId: step.id,
      attemptsMade: step.attemptsMade,
      status: step.status,
    };
  }

  validateTransition(
    WORKFLOW_STEP_TRANSITIONS,
    'workflowStep',
    [step.status],
    'processing',
  );

  const claimed = await (prisma as any).workflowStep.updateMany({
    where: {
      id: step.id,
      status: step.status,
      version: step.version,
    },
    data: {
      status: 'processing',
      currentJobId: input.jobId,
      lastHeartbeatAt: now,
      failureCode: null,
      failureMessage: null,
      attemptsMade: { increment: 1 },
      version: { increment: 1 },
    },
  });

  if (claimed.count !== 1) {
    return {
      claimed: false,
      reason: 'lost_cas',
      stepId: step.id,
      attemptsMade: step.attemptsMade,
      status: step.status,
    };
  }

  return {
    claimed: true,
    stepId: step.id,
    attemptsMade: step.attemptsMade + 1,
  };
}

export async function transitionWorkflowStep(
  prisma: PrismaClient,
  researchProjectId: string,
  stepType: WorkflowStepType,
  stepKey: string,
  fromStatus: string | string[],
  toStatus: string,
  data: WorkflowStepTransitionData = {},
): Promise<TransitionResult> {
  const fromStatuses = Array.isArray(fromStatus) ? fromStatus : [fromStatus];
  validateTransition(WORKFLOW_STEP_TRANSITIONS, 'workflowStep', fromStatuses, toStatus);

  const result = await (prisma as any).workflowStep.updateMany({
    where: {
      workflow: { researchProjectId },
      stepType,
      stepKey,
      status: { in: fromStatuses },
    },
    data: {
      status: toStatus,
      ...data,
    },
  });

  return { transitioned: result.count > 0 };
}

export async function heartbeatWorkflowStep(
  prisma: PrismaClient,
  researchProjectId: string,
  stepType: WorkflowStepType,
  stepKey: string,
  jobId: string,
): Promise<TransitionResult> {
  const result = await (prisma as any).workflowStep.updateMany({
    where: {
      workflow: { researchProjectId },
      stepType,
      stepKey,
      status: 'processing',
      currentJobId: jobId,
    },
    data: { lastHeartbeatAt: new Date() },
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

export function isLegalWorkflowStepTransition(from: string, to: string): boolean {
  return WORKFLOW_STEP_TRANSITIONS[from]?.includes(to) ?? false;
}

// ---------------------------------------------------------------------------
// Exports for testing and external reference
// ---------------------------------------------------------------------------

export const TRANSITIONS = {
  project: PROJECT_TRANSITIONS,
  task: TASK_TRANSITIONS,
  reportVersion: REPORT_VERSION_TRANSITIONS,
  workflowStep: WORKFLOW_STEP_TRANSITIONS,
} as const;
