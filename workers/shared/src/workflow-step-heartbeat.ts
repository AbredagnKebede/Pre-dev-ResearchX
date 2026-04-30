import { heartbeatWorkflowStep, WORKFLOW_STEP_TYPES } from './state-machine';

type WorkflowStepType = (typeof WORKFLOW_STEP_TYPES)[keyof typeof WORKFLOW_STEP_TYPES];

interface WorkflowStepHeartbeatLogger {
  warn: (message: string, meta?: Record<string, unknown>) => void;
}

interface RunWithWorkflowStepHeartbeatArgs<T> {
  enabled: boolean;
  prisma: unknown;
  researchProjectId: string;
  stepType: WorkflowStepType;
  stepKey: string;
  jobId: string;
  operation: () => Promise<T>;
  logger: WorkflowStepHeartbeatLogger;
  intervalMs?: number;
}

const DEFAULT_WORKFLOW_HEARTBEAT_INTERVAL_MS = 15_000;

export async function runWithWorkflowStepHeartbeat<T>(
  args: RunWithWorkflowStepHeartbeatArgs<T>,
): Promise<T> {
  if (!args.enabled) {
    return args.operation();
  }

  const intervalMs = args.intervalMs ?? DEFAULT_WORKFLOW_HEARTBEAT_INTERVAL_MS;
  let stopped = false;

  const beat = async () => {
    try {
      await heartbeatWorkflowStep(
        args.prisma as any,
        args.researchProjectId,
        args.stepType,
        args.stepKey,
        args.jobId,
      );
    } catch (error) {
      args.logger.warn('Workflow step heartbeat failed', {
        stepType: args.stepType,
        stepKey: args.stepKey,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const timer = setInterval(() => {
    if (!stopped) {
      void beat();
    }
  }, intervalMs);
  timer.unref?.();

  try {
    await beat();
    return await args.operation();
  } finally {
    stopped = true;
    clearInterval(timer);
  }
}
