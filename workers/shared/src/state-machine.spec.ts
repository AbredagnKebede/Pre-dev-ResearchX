import {
  transitionProject,
  transitionTask,
  transitionReportVersion,
  claimOrReclaimTask,
  claimWorkflowStep,
  ensureWorkflowStep,
  heartbeatWorkflowStep,
  isLegalProjectTransition,
  isLegalTaskTransition,
  isLegalReportVersionTransition,
  isLegalWorkflowStepTransition,
  IllegalTransitionError,
  transitionWorkflowStep,
  TRANSITIONS,
  WORKFLOW_STEP_TYPES,
} from './state-machine';

// ---------------------------------------------------------------------------
// Mock PrismaClient — only .updateMany is used by state-machine functions
// ---------------------------------------------------------------------------

function createMockPrisma(updateManyResult = { count: 1 }) {
  const workflowStepRecord = {
    id: 'step-1',
    status: 'pending',
    attemptsMade: 0,
    maxAttempts: 3,
    currentJobId: null,
    lastHeartbeatAt: null,
    version: 0,
  };
  return {
    researchProject: { updateMany: jest.fn().mockResolvedValue(updateManyResult) },
    researchTask: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue(updateManyResult),
    },
    reportVersion: { updateMany: jest.fn().mockResolvedValue(updateManyResult) },
    researchWorkflow: {
      upsert: jest.fn().mockResolvedValue({ id: 'workflow-1' }),
    },
    workflowStep: {
      upsert: jest.fn().mockResolvedValue(workflowStepRecord),
      updateMany: jest.fn().mockResolvedValue(updateManyResult),
    },
  } as any;
}

// ===========================================================================
// 1. Pure validation logic (no DB)
// ===========================================================================

describe('Transition map completeness', () => {
  test('project transitions cover all canonical statuses', () => {
    const expected = [
      'submitted', 'queued', 'processing', 'synthesizing', 'rendering',
      'completed', 'refining', 'failed',
    ];
    expect(Object.keys(TRANSITIONS.project).sort()).toEqual(expected.sort());
  });

  test('task transitions cover all non-terminal statuses', () => {
    // 'completed' is terminal — no outgoing transitions
    const expected = ['pending', 'processing', 'failed'];
    expect(Object.keys(TRANSITIONS.task).sort()).toEqual(expected.sort());
  });

  test('reportVersion transitions cover all non-terminal statuses', () => {
    // 'ready' is terminal — no outgoing transitions
    const expected = ['generating', 'degraded', 'pdf_pending', 'failed'];
    expect(Object.keys(TRANSITIONS.reportVersion).sort()).toEqual(expected.sort());
  });

  test('workflow step transitions cover durable step statuses', () => {
    const expected = ['pending', 'processing', 'failed', 'completed', 'skipped'];
    expect(Object.keys(TRANSITIONS.workflowStep).sort()).toEqual(expected.sort());
  });
});

describe('isLegalProjectTransition', () => {
  const legal = [
    ['submitted', 'queued'],
    ['submitted', 'processing'],
    ['submitted', 'failed'],
    ['queued', 'processing'],
    ['queued', 'failed'],
    ['processing', 'synthesizing'],
    ['processing', 'completed'],
    ['processing', 'failed'],
    ['synthesizing', 'rendering'],
    ['synthesizing', 'failed'],
    ['rendering', 'completed'],
    ['rendering', 'failed'],
    ['completed', 'refining'],
    ['refining', 'synthesizing'],
    ['refining', 'completed'],
    ['refining', 'failed'],
    ['failed', 'processing'],
    ['failed', 'queued'],
  ];

  test.each(legal)('%s → %s is legal', (from, to) => {
    expect(isLegalProjectTransition(from, to)).toBe(true);
  });

  const illegal = [
    ['completed', 'processing'],
    ['processing', 'submitted'],
    ['queued', 'submitted'],
    ['completed', 'failed'],
    ['submitted', 'completed'],
    ['submitted', 'refining'],
    ['rendering', 'synthesizing'],  // can't go backwards
    ['synthesizing', 'processing'], // can't go backwards
  ];

  test.each(illegal)('%s → %s is illegal', (from, to) => {
    expect(isLegalProjectTransition(from, to)).toBe(false);
  });

  test('unknown status returns false', () => {
    expect(isLegalProjectTransition('nonexistent', 'processing')).toBe(false);
  });
});

describe('isLegalTaskTransition', () => {
  test('pending → processing is legal', () => {
    expect(isLegalTaskTransition('pending', 'processing')).toBe(true);
  });

  test('processing → completed is legal', () => {
    expect(isLegalTaskTransition('processing', 'completed')).toBe(true);
  });

  test('processing → pending is legal for retryable in-flight failures', () => {
    expect(isLegalTaskTransition('processing', 'pending')).toBe(true);
  });

  test('failed → pending is legal (retry)', () => {
    expect(isLegalTaskTransition('failed', 'pending')).toBe(true);
  });

  test('completed → processing is illegal', () => {
    expect(isLegalTaskTransition('completed', 'processing')).toBe(false);
  });

  test('pending → completed is illegal (must go through processing)', () => {
    expect(isLegalTaskTransition('pending', 'completed')).toBe(false);
  });
});

describe('isLegalReportVersionTransition', () => {
  test('generating → ready is legal', () => {
    expect(isLegalReportVersionTransition('generating', 'ready')).toBe(true);
  });

  test('generating → pdf_pending is legal (synthesis done, PDF queued)', () => {
    expect(isLegalReportVersionTransition('generating', 'pdf_pending')).toBe(true);
  });

  test('generating → failed is legal', () => {
    expect(isLegalReportVersionTransition('generating', 'failed')).toBe(true);
  });

  test('pdf_pending → ready is legal (PDF generated)', () => {
    expect(isLegalReportVersionTransition('pdf_pending', 'ready')).toBe(true);
  });

  test('pdf_pending → failed is legal (PDF worker crashed)', () => {
    expect(isLegalReportVersionTransition('pdf_pending', 'failed')).toBe(true);
  });

  test('ready → failed is illegal', () => {
    expect(isLegalReportVersionTransition('ready', 'failed')).toBe(false);
  });

  test('failed → generating is legal (retry)', () => {
    expect(isLegalReportVersionTransition('failed', 'generating')).toBe(true);
  });
});

describe('isLegalWorkflowStepTransition', () => {
  test('allows pending → processing claim', () => {
    expect(isLegalWorkflowStepTransition('pending', 'processing')).toBe(true);
  });

  test('allows processing → pending retry', () => {
    expect(isLegalWorkflowStepTransition('processing', 'pending')).toBe(true);
  });

  test('allows processing → processing stale reclaim', () => {
    expect(isLegalWorkflowStepTransition('processing', 'processing')).toBe(true);
  });

  test('allows failed → processing explicit retry', () => {
    expect(isLegalWorkflowStepTransition('failed', 'processing')).toBe(true);
  });

  test('rejects completed → processing', () => {
    expect(isLegalWorkflowStepTransition('completed', 'processing')).toBe(false);
  });
});

// ===========================================================================
// 2. transitionProject — Prisma integration
// ===========================================================================

describe('transitionProject', () => {
  test('executes updateMany with correct where clause for single from-status', async () => {
    const prisma = createMockPrisma({ count: 1 });
    const result = await transitionProject(prisma, 'proj-1', 'submitted', 'queued');

    expect(result.transitioned).toBe(true);
    expect(prisma.researchProject.updateMany).toHaveBeenCalledWith({
      where: { id: 'proj-1', status: { in: ['submitted'] } },
      data: expect.objectContaining({ status: 'queued' }),
    });
  });

  test('accepts array of from-statuses', async () => {
    const prisma = createMockPrisma({ count: 1 });
    await transitionProject(prisma, 'proj-1', ['submitted', 'queued'], 'processing');

    expect(prisma.researchProject.updateMany).toHaveBeenCalledWith({
      where: { id: 'proj-1', status: { in: ['submitted', 'queued'] } },
      data: expect.objectContaining({ status: 'processing' }),
    });
  });

  test('returns transitioned: false when no row matched (stale state)', async () => {
    const prisma = createMockPrisma({ count: 0 });
    const result = await transitionProject(prisma, 'proj-1', 'submitted', 'queued');

    expect(result.transitioned).toBe(false);
  });

  test('passes additional data (completedAt) to the update', async () => {
    const prisma = createMockPrisma({ count: 1 });
    const completedAt = new Date('2026-04-22T00:00:00Z');
    await transitionProject(prisma, 'proj-1', 'processing', 'completed', { completedAt });

    expect(prisma.researchProject.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ completedAt }),
      }),
    );
  });

  test('throws IllegalTransitionError for forbidden transition', async () => {
    const prisma = createMockPrisma();
    await expect(
      transitionProject(prisma, 'proj-1', 'completed', 'processing'),
    ).rejects.toThrow(IllegalTransitionError);

    // Prisma should never be called for illegal transitions
    expect(prisma.researchProject.updateMany).not.toHaveBeenCalled();
  });

  test('always sets updatedAt', async () => {
    const prisma = createMockPrisma({ count: 1 });
    await transitionProject(prisma, 'proj-1', 'submitted', 'queued');

    const callData = prisma.researchProject.updateMany.mock.calls[0][0].data;
    expect(callData.updatedAt).toBeInstanceOf(Date);
  });
});

// ===========================================================================
// 3. transitionTask — Prisma integration
// ===========================================================================

describe('transitionTask', () => {
  test('transitions pending → processing', async () => {
    const prisma = createMockPrisma({ count: 1 });
    const result = await transitionTask(prisma, 'task-1', 'pending', 'processing', {
      startedAt: new Date(),
    });

    expect(result.transitioned).toBe(true);
    expect(prisma.researchTask.updateMany).toHaveBeenCalledWith({
      where: { id: 'task-1', status: { in: ['pending'] } },
      data: expect.objectContaining({ status: 'processing' }),
    });
  });

  test('transitions processing → completed with result data', async () => {
    const prisma = createMockPrisma({ count: 1 });
    await transitionTask(prisma, 'task-1', 'processing', 'completed', {
      completedAt: new Date(),
      executionTimeMs: 5000,
      resultData: { analysis: 'test' },
      markdownReport: '# Report',
    });

    const callData = prisma.researchTask.updateMany.mock.calls[0][0].data;
    expect(callData.resultData).toEqual({ analysis: 'test' });
    expect(callData.markdownReport).toBe('# Report');
  });

  test('returns false for stale processing → completed (another worker completed it)', async () => {
    const prisma = createMockPrisma({ count: 0 });
    const result = await transitionTask(prisma, 'task-1', 'processing', 'completed');
    expect(result.transitioned).toBe(false);
  });

  test('rejects completed → processing (illegal)', async () => {
    const prisma = createMockPrisma();
    await expect(
      transitionTask(prisma, 'task-1', 'completed', 'processing'),
    ).rejects.toThrow(IllegalTransitionError);
  });

  test('allows failed → pending for retry', async () => {
    const prisma = createMockPrisma({ count: 1 });
    const result = await transitionTask(prisma, 'task-1', 'failed', 'pending');
    expect(result.transitioned).toBe(true);
  });
});

// ===========================================================================
// 4. transitionReportVersion
// ===========================================================================

describe('transitionReportVersion', () => {
  test('transitions generating → ready', async () => {
    const prisma = createMockPrisma({ count: 1 });
    const result = await transitionReportVersion(prisma, 'rv-1', 'generating', 'ready');
    expect(result.transitioned).toBe(true);
  });

  test('transitions generating → failed', async () => {
    const prisma = createMockPrisma({ count: 1 });
    const result = await transitionReportVersion(prisma, 'rv-1', 'generating', 'failed');
    expect(result.transitioned).toBe(true);
  });

  test('transitions degraded → ready after explicit degraded PDF rendering', async () => {
    const prisma = createMockPrisma({ count: 1 });
    const result = await transitionReportVersion(prisma, 'rv-1', 'degraded', 'ready');
    expect(result.transitioned).toBe(true);
  });

  test('rejects ready → failed (terminal state)', async () => {
    const prisma = createMockPrisma();
    await expect(
      transitionReportVersion(prisma, 'rv-1', 'ready', 'failed'),
    ).rejects.toThrow(IllegalTransitionError);
  });
});

// ===========================================================================
// 5. Concurrency simulation (stale state race)
// ===========================================================================

describe('Concurrency: two workers race to transition the same task', () => {
  test('only one succeeds when both try pending → processing', async () => {
    // Simulate: first call succeeds (count: 1), second finds no matching row (count: 0)
    const prisma1 = createMockPrisma({ count: 1 });
    const prisma2 = createMockPrisma({ count: 0 });

    const [result1, result2] = await Promise.all([
      transitionTask(prisma1, 'task-1', 'pending', 'processing'),
      transitionTask(prisma2, 'task-1', 'pending', 'processing'),
    ]);

    // Exactly one transition should succeed
    expect(result1.transitioned).toBe(true);
    expect(result2.transitioned).toBe(false);
  });
});

describe('claimOrReclaimTask', () => {
  it('claims only pending tasks in the normal path', async () => {
    const prisma = createMockPrisma({ count: 1 });
    prisma.researchTask.findUnique.mockResolvedValue({
      status: 'pending',
      version: 3,
      startedAt: null,
      currentJobId: null,
      attemptsMade: 1,
    });

    const result = await claimOrReclaimTask(prisma, 'task-1', 'job-1');

    expect(result).toEqual({ claimed: true, attemptsMade: 2 });
    expect(prisma.researchTask.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'task-1',
        status: 'pending',
        version: 3,
      },
      data: expect.objectContaining({
        status: 'processing',
        currentJobId: 'job-1',
        attemptsMade: { increment: 1 },
      }),
    });
  });

  it('does not claim failed tasks from stale normal jobs', async () => {
    const prisma = createMockPrisma({ count: 1 });
    prisma.researchTask.findUnique.mockResolvedValue({
      status: 'failed',
      version: 3,
      startedAt: new Date(),
      currentJobId: 'old-job',
      attemptsMade: 2,
    });

    const result = await claimOrReclaimTask(prisma, 'task-1', 'job-1');

    expect(result).toEqual({
      claimed: false,
      reason: 'terminal_status',
      status: 'failed',
    });
    expect(prisma.researchTask.updateMany).not.toHaveBeenCalled();
  });

  it('uses status in the CAS predicate so terminal transitions cannot be resurrected', async () => {
    const prisma = createMockPrisma({ count: 0 });
    prisma.researchTask.findUnique.mockResolvedValue({
      status: 'pending',
      version: 3,
      startedAt: null,
      currentJobId: null,
      attemptsMade: 1,
    });

    const result = await claimOrReclaimTask(prisma, 'task-1', 'job-1');

    expect(result).toEqual({ claimed: false, reason: 'lost_cas' });
    expect(prisma.researchTask.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'pending',
          version: 3,
        }),
      }),
    );
  });
});

describe('workflow step helpers', () => {
  it('upserts workflow and step with stable identity', async () => {
    const prisma = createMockPrisma();

    const step = await ensureWorkflowStep(prisma, {
      researchProjectId: 'project-1',
      stepType: WORKFLOW_STEP_TYPES.SUBMISSION,
      stepKey: 'project-1',
      maxAttempts: 2,
      correlationId: 'correlation-1',
      metadata: { source: 'test' },
    });

    expect(step.id).toBe('step-1');
    expect(prisma.researchWorkflow.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { researchProjectId: 'project-1' },
      }),
    );
    expect(prisma.workflowStep.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workflowId_stepType_stepKey: {
            workflowId: 'workflow-1',
            stepType: WORKFLOW_STEP_TYPES.SUBMISSION,
            stepKey: 'project-1',
          },
        },
        create: expect.objectContaining({
          workflowId: 'workflow-1',
          maxAttempts: 2,
          metadata: { source: 'test' },
        }),
      }),
    );
  });

  it('claims pending step with CAS and increments attempts', async () => {
    const prisma = createMockPrisma({ count: 1 });

    const result = await claimWorkflowStep(prisma, {
      researchProjectId: 'project-1',
      stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
      stepKey: 'task-1',
      jobId: 'job-1',
      maxAttempts: 3,
    });

    expect(result).toEqual({ claimed: true, stepId: 'step-1', attemptsMade: 1 });
    expect(prisma.workflowStep.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'step-1',
        status: 'pending',
        version: 0,
      },
      data: expect.objectContaining({
        status: 'processing',
        currentJobId: 'job-1',
        attemptsMade: { increment: 1 },
        version: { increment: 1 },
      }),
    });
  });

  it('does not claim terminal workflow steps', async () => {
    const prisma = createMockPrisma();
    prisma.workflowStep.upsert.mockResolvedValue({
      id: 'step-1',
      status: 'completed',
      attemptsMade: 1,
      maxAttempts: 3,
      currentJobId: null,
      lastHeartbeatAt: new Date(),
      version: 2,
    });

    const result = await claimWorkflowStep(prisma, {
      researchProjectId: 'project-1',
      stepType: WORKFLOW_STEP_TYPES.PDF,
      stepKey: 'report-1',
      jobId: 'job-1',
      maxAttempts: 3,
    });

    expect(result).toEqual({
      claimed: false,
      reason: 'terminal_status',
      stepId: 'step-1',
      status: 'completed',
    });
    expect(prisma.workflowStep.updateMany).not.toHaveBeenCalled();
  });

  it('respects workflow step attempt caps', async () => {
    const prisma = createMockPrisma();
    prisma.workflowStep.upsert.mockResolvedValue({
      id: 'step-1',
      status: 'failed',
      attemptsMade: 3,
      maxAttempts: 3,
      currentJobId: null,
      lastHeartbeatAt: null,
      version: 3,
    });

    const result = await claimWorkflowStep(prisma, {
      researchProjectId: 'project-1',
      stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
      stepKey: 'initial-v1',
      jobId: 'job-1',
      maxAttempts: 3,
    });

    expect(result).toEqual({
      claimed: false,
      reason: 'max_attempts_exceeded',
      stepId: 'step-1',
      attemptsMade: 3,
      status: 'failed',
    });
  });

  it('reclaims stale processing workflow step from a different job', async () => {
    const prisma = createMockPrisma({ count: 1 });
    prisma.workflowStep.upsert.mockResolvedValue({
      id: 'step-1',
      status: 'processing',
      attemptsMade: 1,
      maxAttempts: 3,
      currentJobId: 'old-job',
      lastHeartbeatAt: new Date(Date.now() - 60_000),
      version: 4,
    });

    const result = await claimWorkflowStep(prisma, {
      researchProjectId: 'project-1',
      stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
      stepKey: 'initial-v1',
      jobId: 'new-job',
      maxAttempts: 3,
      staleAfterMs: 1000,
    });

    expect(result).toEqual({ claimed: true, stepId: 'step-1', attemptsMade: 2 });
    expect(prisma.workflowStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'step-1', status: 'processing', version: 4 }),
      }),
    );
  });

  it('reclaims stale processing workflow step from the same job after a worker crash', async () => {
    const prisma = createMockPrisma({ count: 1 });
    prisma.workflowStep.upsert.mockResolvedValue({
      id: 'step-1',
      status: 'processing',
      attemptsMade: 1,
      maxAttempts: 3,
      currentJobId: 'same-job',
      lastHeartbeatAt: new Date(Date.now() - 60_000),
      version: 4,
    });

    const result = await claimWorkflowStep(prisma, {
      researchProjectId: 'project-1',
      stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
      stepKey: 'initial-v1',
      jobId: 'same-job',
      maxAttempts: 3,
      staleAfterMs: 1000,
    });

    expect(result).toEqual({ claimed: true, stepId: 'step-1', attemptsMade: 2 });
    expect(prisma.workflowStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'step-1',
          status: 'processing',
          version: 4,
        }),
        data: expect.objectContaining({
          currentJobId: 'same-job',
          attemptsMade: { increment: 1 },
        }),
      }),
    );
  });

  it('does not reclaim active workflow step from a different job before stale cutoff', async () => {
    const prisma = createMockPrisma({ count: 1 });
    prisma.workflowStep.upsert.mockResolvedValue({
      id: 'step-1',
      status: 'processing',
      attemptsMade: 1,
      maxAttempts: 3,
      currentJobId: 'old-job',
      lastHeartbeatAt: new Date(),
      version: 4,
    });

    const result = await claimWorkflowStep(prisma, {
      researchProjectId: 'project-1',
      stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
      stepKey: 'initial-v1',
      jobId: 'new-job',
      maxAttempts: 3,
      staleAfterMs: 60_000,
    });

    expect(result).toMatchObject({ claimed: false, reason: 'lost_cas' });
    expect(prisma.workflowStep.updateMany).not.toHaveBeenCalled();
  });

  it('transitions workflow step by project, type, and key', async () => {
    const prisma = createMockPrisma({ count: 1 });

    const result = await transitionWorkflowStep(
      prisma,
      'project-1',
      WORKFLOW_STEP_TYPES.QUALITY_GATE,
      'task-1',
      'processing',
      'completed',
      { outputChecksum: 'a'.repeat(64), currentJobId: null },
    );

    expect(result.transitioned).toBe(true);
    expect(prisma.workflowStep.updateMany).toHaveBeenCalledWith({
      where: {
        workflow: { researchProjectId: 'project-1' },
        stepType: WORKFLOW_STEP_TYPES.QUALITY_GATE,
        stepKey: 'task-1',
        status: { in: ['processing'] },
      },
      data: {
        status: 'completed',
        outputChecksum: 'a'.repeat(64),
        currentJobId: null,
      },
    });
  });

  it('updates heartbeat only for current processing owner', async () => {
    const prisma = createMockPrisma({ count: 1 });

    const result = await heartbeatWorkflowStep(
      prisma,
      'project-1',
      WORKFLOW_STEP_TYPES.TASK_EXECUTION,
      'task-1',
      'job-1',
    );

    expect(result.transitioned).toBe(true);
    expect(prisma.workflowStep.updateMany).toHaveBeenCalledWith({
      where: {
        workflow: { researchProjectId: 'project-1' },
        stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
        stepKey: 'task-1',
        status: 'processing',
        currentJobId: 'job-1',
      },
      data: { lastHeartbeatAt: expect.any(Date) },
    });
  });
});
