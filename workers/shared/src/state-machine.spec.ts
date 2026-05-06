import {
  transitionProject,
  transitionTask,
  transitionReportVersion,
  isLegalProjectTransition,
  isLegalTaskTransition,
  isLegalReportVersionTransition,
  IllegalTransitionError,
  TRANSITIONS,
} from './state-machine';

// ---------------------------------------------------------------------------
// Mock PrismaClient — only .updateMany is used by state-machine functions
// ---------------------------------------------------------------------------

function createMockPrisma(updateManyResult = { count: 1 }) {
  return {
    researchProject: { updateMany: jest.fn().mockResolvedValue(updateManyResult) },
    researchTask: { updateMany: jest.fn().mockResolvedValue(updateManyResult) },
    reportVersion: { updateMany: jest.fn().mockResolvedValue(updateManyResult) },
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
    const expected = ['generating', 'pdf_pending', 'failed'];
    expect(Object.keys(TRANSITIONS.reportVersion).sort()).toEqual(expected.sort());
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
