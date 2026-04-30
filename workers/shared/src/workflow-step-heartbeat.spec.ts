const heartbeatWorkflowStepMock = jest.fn();

jest.mock('./state-machine', () => ({
  heartbeatWorkflowStep: heartbeatWorkflowStepMock,
  WORKFLOW_STEP_TYPES: {
    TASK_EXECUTION: 'task_execution',
  },
}));

import { runWithWorkflowStepHeartbeat } from './workflow-step-heartbeat';

describe('runWithWorkflowStepHeartbeat', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    heartbeatWorkflowStepMock.mockResolvedValue({ updated: true });
  });

  it('runs the operation without heartbeat when disabled', async () => {
    const operation = jest.fn().mockResolvedValue('ok');

    await expect(
      runWithWorkflowStepHeartbeat({
        enabled: false,
        prisma: {},
        researchProjectId: 'project-1',
        stepType: 'task_execution',
        stepKey: 'task-1',
        jobId: 'job-1',
        operation,
        logger: { warn: jest.fn() },
      }),
    ).resolves.toBe('ok');

    expect(operation).toHaveBeenCalledTimes(1);
    expect(heartbeatWorkflowStepMock).not.toHaveBeenCalled();
  });

  it('beats immediately and clears heartbeat interval after operation settles', async () => {
    jest.useFakeTimers();
    const operation = jest.fn().mockResolvedValue('done');

    await expect(
      runWithWorkflowStepHeartbeat({
        enabled: true,
        prisma: { name: 'prisma' },
        researchProjectId: 'project-1',
        stepType: 'task_execution',
        stepKey: 'task-1',
        jobId: 'job-1',
        operation,
        logger: { warn: jest.fn() },
        intervalMs: 1000,
      }),
    ).resolves.toBe('done');

    jest.advanceTimersByTime(5000);

    expect(heartbeatWorkflowStepMock).toHaveBeenCalledTimes(1);
    expect(heartbeatWorkflowStepMock).toHaveBeenCalledWith(
      { name: 'prisma' },
      'project-1',
      'task_execution',
      'task-1',
      'job-1',
    );
    jest.useRealTimers();
  });

  it('logs heartbeat failures without interrupting the operation', async () => {
    const warn = jest.fn();
    heartbeatWorkflowStepMock.mockRejectedValueOnce(new Error('db down'));

    await expect(
      runWithWorkflowStepHeartbeat({
        enabled: true,
        prisma: {},
        researchProjectId: 'project-1',
        stepType: 'task_execution',
        stepKey: 'task-1',
        jobId: 'job-1',
        operation: jest.fn().mockResolvedValue('ok'),
        logger: { warn },
      }),
    ).resolves.toBe('ok');

    expect(warn).toHaveBeenCalledWith(
      'Workflow step heartbeat failed',
      expect.objectContaining({
        stepType: 'task_execution',
        stepKey: 'task-1',
        error: 'db down',
      }),
    );
  });
});
