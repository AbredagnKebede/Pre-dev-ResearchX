// ── Mock layer ───────────────────────────────────────────────────────────

type TaskRow = {
  id: string;
  researchProjectId: string;
  taskId: string;
  taskName: string;
  assignedAgent: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  refinementVersionId: string | null;
  resultData?: unknown;
  markdownReport?: string | null;
  currentJobId?: string | null;
  createdAt?: Date;
  startedAt?: Date | null;
};

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const CORRELATION_ID = 'c3333333-3333-3333-3333-333333333333';
const REPORT_VERSION_ID = 'd4444444-4444-4444-4444-444444444444';
const TASK_ROW_IDS = [
  'b1111111-1111-1111-1111-111111111111',
  'b2222222-2222-2222-2222-222222222222',
];

let projectStatus = 'submitted';
let taskRows: TaskRow[] = [];

const prismaMocks: any = {
  researchProject: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
  researchTask: {
    createMany: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    findFirst: jest.fn(),
  },
  reportVersion: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    upsert: jest.fn(),
  },
  benchmarkScore: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  outboxEvent: {
    createMany: jest.fn(),
    findFirst: jest.fn(),
    upsert: jest.fn(),
  },
  workflowStep: {
    findFirst: jest.fn(),
    upsert: jest.fn(),
  },
  researchWorkflow: {
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  $transaction: jest.fn((cb) => cb(prismaMocks)),
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn().mockImplementation(() => prismaMocks),
}));

jest.mock('@workers/shared/dependencies', () => ({
  getWorkerPrisma: jest.fn(() => prismaMocks),
  getWorkerRedisConnection: jest.fn(() => ({})),
}));

jest.mock('@workers/shared/logger', () => ({
  createLogger: jest.fn(() => ({
    child: jest.fn(() => ({
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    })),
  })),
}));

jest.mock('@workers/shared/metrics', () => ({
  metrics: {
    increment: jest.fn(),
    observe: jest.fn(),
  },
}));

const mockWorkflowFlags = {
  WORKFLOW_SHADOW: true,
  WORKFLOW_CUTOVER: false,
  SYNTHESIS_CHECKSUM: false,
};

jest.mock('@workers/shared/feature-flags', () => ({
  FLAGS: mockWorkflowFlags,
}));

jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('path', () => ({
  ...jest.requireActual('path'),
  resolve: jest.fn((...args: string[]) => args.join('/')),
}));

const synthesisQueueMock = { add: jest.fn().mockResolvedValue(undefined) };
const pdfQueueMock = { add: jest.fn().mockResolvedValue(undefined) };

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation((queueName: string) => {
    if (queueName === 'research-synthesis') {
      return synthesisQueueMock;
    }
    if (queueName === 'pdf-generation') {
      return pdfQueueMock;
    }
    return { add: jest.fn().mockResolvedValue(undefined) };
  }),
}));

jest.mock('@workers/shared/redis', () => ({
  createConnection: jest.fn().mockReturnValue({}),
}));

jest.mock('@workers/shared/progress', () => ({
  publishProgressUpdate: jest.fn().mockResolvedValue(undefined),
}));

const callProjectManagerAIMock = jest.fn();
jest.mock('@backend/modules/ai/clients/project-manager-client', () => ({
  callProjectManagerAI: callProjectManagerAIMock,
}));

const callExpertAgentMock = jest.fn();
jest.mock('@backend/modules/ai/clients/expert-agent-client', () => ({
  callExpertAgent: callExpertAgentMock,
}));

const callIntegrationAIMock = jest.fn();
jest.mock('@backend/modules/ai/clients/integration-client', () => ({
  callIntegrationAIWithMetadata: callIntegrationAIMock,
  callIntegrationAIPartialWithMetadata: jest.fn(),
}));

const scoreOutputMock = jest.fn();
const createQualityFindingsMock = jest.fn();
jest.mock('@backend/modules/ai/agents/quality/quality-scorer', () => ({
  createQualityFindings: createQualityFindingsMock,
  scoreOutput: scoreOutputMock,
}));

const stateMachineMocks = {
  transitionTask: jest.fn(),
  transitionProject: jest.fn(),
  transitionReportVersion: jest.fn(),
  claimOrReclaimTask: jest.fn(),
  claimWorkflowStep: jest.fn().mockResolvedValue({ claimed: true, stepId: 'step-1', attemptsMade: 1 }),
  ensureWorkflowStep: jest.fn().mockResolvedValue({
    id: 'step-1',
    status: 'pending',
    attemptsMade: 0,
    maxAttempts: 3,
    currentJobId: null,
    lastHeartbeatAt: null,
    version: 0,
  }),
  ensureWorkflowSteps: jest.fn().mockResolvedValue(undefined),
  transitionWorkflowStep: jest.fn().mockResolvedValue({ transitioned: true }),
  heartbeatWorkflowStep: jest.fn().mockResolvedValue({ updated: true }),
  MAX_TASK_ATTEMPTS: 5,
  WORKFLOW_STEP_TYPES: {
    SUBMISSION: 'submission',
    TASK_EXECUTION: 'task_execution',
    QUALITY_GATE: 'quality_gate',
    SYNTHESIS: 'synthesis',
    PDF: 'pdf',
    EMBEDDINGS: 'embeddings',
  },
};
jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

import { getLLMResponseFixture } from '@workers/shared/testing/llm-response-fixtures';

import { processSubmission } from './submission.processor';
import { processSynthesis } from './synthesis.processor';
import { processTask } from './task.processor';
import { processWatchdog } from './watchdog.processor';

const PM_TASKS = [
  {
    task_id: 'market_intelligence',
    task_name: 'Market Intelligence',
    assigned_agent: 'market_intelligence_agent',
    coverage_tags: ['market'],
  },
  {
    task_id: 'engineering_analysis',
    task_name: 'Engineering Analysis',
    assigned_agent: 'engineering_agent',
    coverage_tags: ['tech'],
  },
];

function makeSubmissionJob(jobOverrides: Record<string, unknown> = {}) {
  return {
    id: `submission-${PROJECT_ID}`,
    data: {
      job_id: `submission-${PROJECT_ID}`,
      correlation_id: CORRELATION_ID,
      research_project_id: PROJECT_ID,
    },
    attemptsMade: 0,
    opts: { attempts: 2 },
    ...jobOverrides,
  } as any;
}

function makeTaskJob(task: {
  task_row_id: string;
  taskId: string;
  task_name: string;
  assigned_agent: string;
}, jobOverrides: Record<string, unknown> = {}) {
  return {
    id: `task-${task.task_row_id}`,
    data: {
      job_id: `task-${task.task_row_id}`,
      correlation_id: CORRELATION_ID,
      research_project_id: PROJECT_ID,
      task_row_id: task.task_row_id,
      task_id: task.taskId,
      task_name: task.task_name,
      assigned_agent: task.assigned_agent,
    },
    attemptsMade: 0,
    opts: { attempts: 3 },
    ...jobOverrides,
  } as any;
}

function makeSynthesisJob(
  payload: Record<string, unknown>,
  jobOverrides: Record<string, unknown> = {},
) {
  return {
    id: payload.job_id,
    data: payload,
    attemptsMade: 0,
    opts: { attempts: 3 },
    ...jobOverrides,
  } as any;
}

function makeSynthesisResult(markdownReport: string) {
  return {
    markdownReport,
    synthesisResults: {
      holisticAnalysis: {
        gaps: [],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      },
      executiveSummary: 'Executive summary',
      nextSteps: 'Next steps',
      benchmarkScores: {
        scores: {
          market_viability: 7,
          implementation_difficulty: 5,
          competitive_advantage: 6,
          financial_feasibility: 6,
          overall_success_probability: 7,
        },
        reasoning: {
          market_viability: { score: 7, factors: [], evidence: [], concerns: [] },
          implementation_difficulty: { score: 5, factors: [], evidence: [], concerns: [] },
          competitive_advantage: { score: 6, factors: [], evidence: [], concerns: [] },
          financial_feasibility: { score: 6, factors: [], evidence: [], concerns: [] },
          overall_success_probability: { score: 7, factors: [], evidence: [], concerns: [] },
        },
      },
      components: {
        holisticAnalysis: {
          status: 'success',
          content: {
            gaps: [],
            cross_references: [],
            thematic_connections: [],
            coherence_issues: [],
          },
          quality_score: 1,
        },
        executiveSummary: {
          status: 'success',
          content: 'Executive summary',
          quality_score: 1,
        },
        nextSteps: {
          status: 'success',
          content: 'Next steps',
          quality_score: 1,
        },
      },
      quality: {
        status: 'passed',
        score: 1,
        findings: [],
        pdfAllowed: true,
      },
    },
  };
}

function makeBudgetExceededError(message = 'Project hard cost ceiling exceeded') {
  const error = new Error(message);
  error.name = 'LLMBudgetExceededError';
  return error;
}

function applySelect(row: Record<string, unknown>, select?: Record<string, boolean>) {
  if (!select) {
    return row;
  }

  return Object.fromEntries(
    Object.keys(select)
      .filter((key) => select[key])
      .map((key) => [key, row[key]]),
  );
}

function matchesWhere(task: TaskRow, where?: Record<string, unknown>): boolean {
  if (!where) {
    return true;
  }

  if (where.researchProjectId && task.researchProjectId !== where.researchProjectId) {
    return false;
  }
  if (where.status && task.status !== where.status) {
    return false;
  }
  if ('refinementVersionId' in where) {
    return task.refinementVersionId === where.refinementVersionId;
  }

  return true;
}

describe('Step 17 mocked full-pipeline integration harness', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});

    projectStatus = 'submitted';
    taskRows = [];

    prismaMocks.researchProject.findUnique.mockImplementation(({ select }: any) => {
      const project = {
        id: PROJECT_ID,
        ownerId: 'owner-1111',
        title: 'ResearchX fixture project',
        description: 'Validate a B2B workflow automation platform.',
        industry: 'SaaS',
        implementationIntent: 'mvp',
        status: projectStatus,
        budgetExceededAt: null,
        owner: { subscriptions: [{ tier: 'basic' }] },
      };
      return Promise.resolve(applySelect(project, select));
    });
    prismaMocks.researchProject.findMany.mockResolvedValue([]);
    prismaMocks.researchProject.updateMany.mockResolvedValue({ count: 1 });

    prismaMocks.researchTask.createMany.mockImplementation(({ data }: any) => {
      taskRows = data.map((task: any, index: number) => ({
        id: TASK_ROW_IDS[index],
        researchProjectId: task.researchProjectId,
        taskId: task.taskId,
        taskName: task.taskName,
        assignedAgent: task.assignedAgent,
        status: task.status,
        refinementVersionId: null,
        currentJobId: null,
        createdAt: new Date(),
        startedAt: null,
      }));
      return Promise.resolve({ count: taskRows.length });
    });

    prismaMocks.researchTask.findMany.mockImplementation((args: any = {}) => {
      const { where, select, orderBy } = args;
      let rows = taskRows.filter((task) => matchesWhere(task, where));
      if (orderBy?.taskId === 'asc') {
        rows = [...rows].sort((a, b) => a.taskId.localeCompare(b.taskId));
      }
      return Promise.resolve(rows.map((row) => applySelect(row as any, select)));
    });
    prismaMocks.researchTask.count.mockResolvedValue(0);
    prismaMocks.researchTask.findFirst.mockResolvedValue(null);

    prismaMocks.reportVersion.findMany.mockResolvedValue([]);
    prismaMocks.reportVersion.findFirst.mockResolvedValue(null);
    prismaMocks.reportVersion.findUnique.mockResolvedValue(null);
    prismaMocks.reportVersion.upsert.mockImplementation(({ create }: any) =>
      Promise.resolve({
        id: REPORT_VERSION_ID,
        researchProjectId: create.researchProjectId,
        versionNumber: create.versionNumber,
        status: create.status,
        markdownContent: create.markdownContent,
      }),
    );
    prismaMocks.reportVersion.updateMany.mockResolvedValue({ count: 0 });
    prismaMocks.benchmarkScore.findUnique.mockResolvedValue(null);
    prismaMocks.benchmarkScore.upsert.mockResolvedValue({});
    prismaMocks.outboxEvent.findFirst.mockResolvedValue(null);
    prismaMocks.workflowStep.findFirst.mockResolvedValue(null);
    prismaMocks.workflowStep.upsert.mockResolvedValue({});

    stateMachineMocks.transitionProject.mockImplementation((_prisma, _projectId, from, to) => {
      const allowed = Array.isArray(from) ? from.includes(projectStatus) : projectStatus === from;
      if (!allowed) {
        return Promise.resolve({ transitioned: false });
      }
      projectStatus = to;
      return Promise.resolve({ transitioned: true });
    });

    stateMachineMocks.claimOrReclaimTask.mockImplementation((_prisma, taskRowId) => {
      const task = taskRows.find((row) => row.id === taskRowId);
      if (!task) {
        return Promise.resolve({ claimed: false, reason: 'not_found' });
      }
      if (task.status === 'completed') {
        return Promise.resolve({ claimed: false, reason: 'already_completed' });
      }
      task.status = 'processing';
      return Promise.resolve({ claimed: true, attemptsMade: 1 });
    });

    stateMachineMocks.transitionTask.mockImplementation((_prisma, taskRowId, _from, to, data) => {
      const task = taskRows.find((row) => row.id === taskRowId);
      if (!task) {
        return Promise.resolve({ transitioned: false });
      }
      task.status = to;
      task.resultData = data?.resultData;
      task.markdownReport = data?.markdownReport;
      task.currentJobId = data?.currentJobId ?? task.currentJobId ?? null;
      task.startedAt = data?.startedAt ?? task.startedAt ?? null;
      return Promise.resolve({ transitioned: true });
    });

    stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: true });
    prismaMocks.researchWorkflow.updateMany.mockResolvedValue({ count: 1 });
    stateMachineMocks.claimWorkflowStep.mockResolvedValue({
      claimed: true,
      stepId: 'step-1',
      attemptsMade: 1,
    });
    stateMachineMocks.ensureWorkflowStep.mockResolvedValue({
      id: 'step-1',
      status: 'pending',
      attemptsMade: 0,
      maxAttempts: 3,
      currentJobId: null,
      lastHeartbeatAt: null,
      version: 0,
    });
    stateMachineMocks.ensureWorkflowSteps.mockResolvedValue(undefined);
    stateMachineMocks.transitionWorkflowStep.mockResolvedValue({ transitioned: true });
    stateMachineMocks.heartbeatWorkflowStep.mockResolvedValue({ updated: true });
    mockWorkflowFlags.WORKFLOW_SHADOW = true;
    mockWorkflowFlags.WORKFLOW_CUTOVER = false;
    mockWorkflowFlags.SYNTHESIS_CHECKSUM = false;

    callProjectManagerAIMock.mockResolvedValue(PM_TASKS);
    callExpertAgentMock.mockImplementation(({ task_name }) => {
      const fixture = getLLMResponseFixture('validOutput');
      return Promise.resolve({
        ...fixture.agentResult,
        result_data: {
          ...fixture.agentResult!.result_data,
          task_name,
        },
        markdown_report: `## ${task_name}\n\n${fixture.agentResult!.markdown_report}`,
      });
    });
    callIntegrationAIMock.mockResolvedValue(
      makeSynthesisResult(
        '## Synthesized Research Report\n\nCombined fixture output with source https://example.com/source.',
      ),
    );
    scoreOutputMock.mockReturnValue({
      score: 0.94,
      belowThreshold: false,
      features: {
        length_score: 1,
        completeness_score: 1,
        placeholder_score: 1,
        citation_score: 0.8,
        structure_score: 0.9,
      },
    });
    createQualityFindingsMock.mockReturnValue([
      {
        type: 'placeholder',
        severity: 'error',
        path: 'markdown_report',
        message: 'Output contains placeholder or template text.',
        repairInstruction: 'Replace placeholders with specific researched analysis.',
      },
    ]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('simulates submission, PM decomposition, task execution, synthesis enqueue, and report version creation', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());

    expect(projectStatus).toBe('processing');
    expect(callProjectManagerAIMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'ResearchX fixture project',
        industry: 'SaaS',
      }),
    );
    expect(submissionResult.tasks).toHaveLength(2);

    const firstTaskResult = await processTask(makeTaskJob(submissionResult.tasks[0]!));

    expect(firstTaskResult).toMatchObject({
      status: 'completed',
      project_outcome: 'waiting',
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);

    const secondTaskResult = await processTask(makeTaskJob(submissionResult.tasks[1]!));

    expect(secondTaskResult).toMatchObject({
      status: 'completed',
      project_outcome: 'synthesis_enqueued',
    });
    const synthesisEvent = prismaMocks.outboxEvent.upsert.mock.calls.find(
      (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
    )?.[0].create;
    expect(synthesisEvent).toMatchObject({
      payload: expect.objectContaining({
        data: expect.objectContaining({
          correlation_id: CORRELATION_ID,
          research_project_id: PROJECT_ID,
          report_version_number: 1,
        }),
        options: expect.objectContaining({ jobId: `synthesis-${PROJECT_ID}` }),
      }),
    });

    const synthesisPayload = synthesisEvent.payload.data;
    const synthesisResult = await processSynthesis(makeSynthesisJob(synthesisPayload));

    expect(callIntegrationAIMock).toHaveBeenCalledWith(PROJECT_ID);
    expect(prismaMocks.reportVersion.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          researchProjectId: PROJECT_ID,
          versionNumber: 1,
          markdownContent: '## Synthesized Research Report\n\nCombined fixture output with source https://example.com/source.',
        }),
      }),
    );
    expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: `pdf-${PROJECT_ID}-v1` },
        create: expect.objectContaining({
          payload: expect.objectContaining({
            data: expect.objectContaining({
              correlation_id: CORRELATION_ID,
              research_project_id: PROJECT_ID,
              report_version_id: REPORT_VERSION_ID,
            }),
            options: expect.objectContaining({ jobId: `pdf-${PROJECT_ID}-v1` }),
          }),
        }),
      }),
    );
    expect(synthesisResult).toEqual({
      research_project_id: PROJECT_ID,
      report_version_id: REPORT_VERSION_ID,
      status: 'synthesized',
    });
    expect(projectStatus).toBe('rendering');
    expect(stateMachineMocks.claimWorkflowStep).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        stepType: 'submission',
        stepKey: PROJECT_ID,
      }),
    );
    expect(stateMachineMocks.ensureWorkflowSteps).toHaveBeenCalledWith(
      expect.anything(),
      expect.arrayContaining([
        expect.objectContaining({ stepType: 'task_execution' }),
        expect.objectContaining({ stepType: 'quality_gate' }),
      ]),
    );
    expect(stateMachineMocks.ensureWorkflowStep).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        stepType: 'pdf',
        stepKey: REPORT_VERSION_ID,
      }),
    );
  });

  it('rewrites hallucinated OSINT assignments before task persistence for non-premium projects', async () => {
    callProjectManagerAIMock.mockResolvedValueOnce([
      {
        task_id: 'osint_scan',
        task_name: 'OSINT Scan',
        assigned_agent: 'osint_ai',
        coverage_tags: ['osint', 'market'],
      },
    ]);

    const submissionResult = await processSubmission(makeSubmissionJob());

    expect(submissionResult.owner_tier).toBe('basic');
    expect(submissionResult.tasks).toEqual([
      expect.objectContaining({
        task_name: 'OSINT Scan',
        assigned_agent: 'market_intelligence_ai',
      }),
    ]);
    expect(prismaMocks.researchTask.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            assignedAgent: 'market_intelligence_ai',
            coverageTags: ['market'],
          }),
        ],
      }),
    );
    expect(prismaMocks.outboxEvent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            payload: expect.objectContaining({
              data: expect.objectContaining({
                assigned_agent: 'market_intelligence_ai',
                tenant_tier: 'basic',
              }),
            }),
          }),
        ],
      }),
    );
  });

  it('retries malformed agent output and only enqueues synthesis after the repaired full task set completes', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());
    const firstTask = submissionResult.tasks[0]!;
    const malformed = getLLMResponseFixture('malformedJson');

    callExpertAgentMock.mockResolvedValueOnce({
      success: false,
      result_data: { error: 'Malformed output' },
      markdown_report: '## Error',
      error: {
        code: 'LLM_OUTPUT_VALIDATION_FAILED',
        message: malformed.description,
        retryable: true,
      },
    });

    await expect(processTask(makeTaskJob(firstTask))).rejects.toThrow(malformed.description);

    expect(taskRows.find((task) => task.id === firstTask.task_row_id)).toMatchObject({
      status: 'pending',
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);

    const retryResult = await processTask(makeTaskJob(firstTask, { attemptsMade: 1 }));

    expect(retryResult).toMatchObject({
      status: 'completed',
      project_outcome: 'waiting',
    });
    expect(taskRows.find((task) => task.id === firstTask.task_row_id)).toMatchObject({
      status: 'completed',
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);

    const secondTaskResult = await processTask(makeTaskJob(submissionResult.tasks[1]!));

    expect(secondTaskResult).toMatchObject({
      status: 'completed',
      project_outcome: 'synthesis_enqueued',
    });
    expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: `synthesis-${PROJECT_ID}` },
      }),
    );
  });

  it('fails forged OSINT task execution permanently without enqueueing synthesis', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'osint_scan',
        taskName: 'OSINT Scan',
        assignedAgent: 'osint_ai',
        status: 'pending',
        refinementVersionId: null,
        currentJobId: null,
        createdAt: new Date(),
        startedAt: null,
      },
    ];
    callExpertAgentMock.mockResolvedValueOnce({
      success: false,
      result_data: { error: 'Agent entitlement required' },
      markdown_report: '## Error',
      error: {
        code: 'AGENT_ENTITLEMENT_REQUIRED',
        message: 'Agent osint_ai requires premium tier or higher; current tier is basic',
        retryable: false,
      },
    });

    const result = await processTask(
      makeTaskJob({
        task_row_id: TASK_ROW_IDS[0]!,
        taskId: 'osint_scan',
        task_name: 'OSINT Scan',
        assigned_agent: 'osint_ai',
      }),
    );

    expect(result).toMatchObject({
      status: 'failed',
      project_outcome: 'project_failed',
    });
    expect(taskRows[0]).toMatchObject({
      status: 'failed',
    });
    expect(prismaMocks.researchProject.updateMany).not.toHaveBeenCalledWith({
      where: { id: PROJECT_ID, budgetExceededAt: null },
      data: { budgetExceededAt: expect.any(Date) },
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);
  });

  it('stops the pipeline when PM decomposition hits the project hard cost ceiling', async () => {
    const discard = jest.fn();
    callProjectManagerAIMock.mockRejectedValueOnce(makeBudgetExceededError());

    await expect(processSubmission(makeSubmissionJob({ discard }))).rejects.toThrow(
      'Project hard cost ceiling exceeded',
    );

    expect(discard).toHaveBeenCalled();
    expect(prismaMocks.researchProject.updateMany).toHaveBeenCalledWith({
      where: { id: PROJECT_ID, budgetExceededAt: null },
      data: { budgetExceededAt: expect.any(Date) },
    });
    expect(projectStatus).toBe('failed');
    expect(prismaMocks.researchTask.createMany).not.toHaveBeenCalled();
  });

  it('fails synthesis permanently when the integration LLM exceeds the project hard cost ceiling', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());
    await processTask(makeTaskJob(submissionResult.tasks[0]!));
    await processTask(makeTaskJob(submissionResult.tasks[1]!));
    const synthesisEvent = prismaMocks.outboxEvent.upsert.mock.calls.find(
      (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
    )?.[0].create;
    const discard = jest.fn();

    callIntegrationAIMock.mockRejectedValueOnce(
      makeBudgetExceededError('Synthesis hard cost ceiling exceeded'),
    );

    await expect(
      processSynthesis(makeSynthesisJob(synthesisEvent.payload.data, { discard })),
    ).rejects.toThrow('Synthesis hard cost ceiling exceeded');

    expect(discard).toHaveBeenCalled();
    expect(prismaMocks.researchProject.updateMany).toHaveBeenCalledWith({
      where: { id: PROJECT_ID, budgetExceededAt: null },
      data: { budgetExceededAt: expect.any(Date) },
    });
    expect(prismaMocks.reportVersion.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'failed' },
      }),
    );
    expect(projectStatus).toBe('failed');
  });

  it('persists degraded synthesis explicitly while still scheduling an allowed degraded PDF', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());
    await processTask(makeTaskJob(submissionResult.tasks[0]!));
    await processTask(makeTaskJob(submissionResult.tasks[1]!));
    const synthesisEvent = prismaMocks.outboxEvent.upsert.mock.calls.find(
      (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
    )?.[0].create;

    callIntegrationAIMock.mockResolvedValueOnce(
      makeSynthesisResult(
        '## Synthesized Research Report\n\n### Synthesis Quality Warning\n\nA degraded synthesis component was accepted with source https://example.com/source.',
      ),
    );

    const synthesisResult = await processSynthesis(makeSynthesisJob(synthesisEvent.payload.data));

    expect(synthesisResult).toEqual({
      research_project_id: PROJECT_ID,
      report_version_id: REPORT_VERSION_ID,
      status: 'synthesized',
    });
    expect(prismaMocks.reportVersion.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          status: 'degraded',
          safetyMetadata: expect.objectContaining({
            synthesis_quality: expect.objectContaining({
              status: 'degraded',
              pdfAllowed: true,
            }),
          }),
        }),
      }),
    );
    expect(stateMachineMocks.transitionReportVersion).not.toHaveBeenCalledWith(
      expect.anything(),
      REPORT_VERSION_ID,
      'generating',
      'pdf_pending',
    );
    expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: `pdf-${PROJECT_ID}-v1` },
      }),
    );
  });

  it('blocks PDF scheduling when synthesized report quality fails', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());
    await processTask(makeTaskJob(submissionResult.tasks[0]!));
    await processTask(makeTaskJob(submissionResult.tasks[1]!));
    const synthesisEvent = prismaMocks.outboxEvent.upsert.mock.calls.find(
      (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
    )?.[0].create;

    prismaMocks.outboxEvent.upsert.mockClear();
    callIntegrationAIMock.mockResolvedValueOnce(makeSynthesisResult('## Bad\nTiny'));

    await expect(processSynthesis(makeSynthesisJob(synthesisEvent.payload.data))).rejects.toThrow(
      'Synthesized report failed quality gate',
    );

    expect(prismaMocks.reportVersion.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'failed' },
      }),
    );
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `pdf-${PROJECT_ID}-v1`,
      ),
    ).toBe(false);
  });

  it('recovers a stale pdf_pending report through the watchdog outbox path', async () => {
    prismaMocks.reportVersion.findMany.mockImplementation((args: any = {}) => {
      if (args.where?.status === 'pdf_pending' && args.select?.versionNumber) {
        return Promise.resolve([
          {
            id: REPORT_VERSION_ID,
            researchProjectId: PROJECT_ID,
            versionNumber: 1,
          },
        ]);
      }
      return Promise.resolve([]);
    });
    prismaMocks.researchProject.findMany.mockResolvedValue([]);
    prismaMocks.researchTask.findMany.mockResolvedValue([]);
    prismaMocks.researchTask.count.mockResolvedValue(1);
    prismaMocks.researchTask.findFirst.mockResolvedValue(null);
    prismaMocks.reportVersion.findFirst.mockResolvedValue(null);

    const result = await processWatchdog({ id: 'watchdog-step-17' } as any);

    expect(result.recovered).toBeGreaterThanOrEqual(1);
    expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          idempotencyKey: expect.stringMatching(
            new RegExp(`^watchdog:pdf:${REPORT_VERSION_ID}:`),
          ),
        },
        create: expect.objectContaining({
          payload: expect.objectContaining({
            queueName: 'pdf-generation',
            jobName: 'generate-pdf',
            data: expect.objectContaining({
              research_project_id: PROJECT_ID,
              report_version_id: REPORT_VERSION_ID,
            }),
            options: expect.objectContaining({
              jobId: expect.stringMatching(new RegExp(`^watchdog-pdf-pdf-${PROJECT_ID}-v1-`)),
            }),
          }),
        }),
      }),
    );
    expect(stateMachineMocks.ensureWorkflowStep).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        researchProjectId: PROJECT_ID,
        stepType: 'pdf',
        stepKey: REPORT_VERSION_ID,
        metadata: expect.objectContaining({
          recovery_reason: 'stuck_pdf_pending',
        }),
      }),
    );
  });

  it('keeps submission behavior non-blocking when workflow shadow claim fails', async () => {
    stateMachineMocks.claimWorkflowStep.mockRejectedValueOnce(new Error('workflow unavailable'));

    const result = await processSubmission(makeSubmissionJob());

    expect(result.tasks).toHaveLength(2);
    expect(callProjectManagerAIMock).toHaveBeenCalled();
  });

  it('keeps submission behavior non-blocking when workflow shadow completion fails', async () => {
    stateMachineMocks.transitionWorkflowStep.mockRejectedValueOnce(
      new Error('submission workflow transition unavailable'),
    );

    const result = await processSubmission(makeSubmissionJob());

    expect(result.tasks).toHaveLength(2);
    expect(projectStatus).toBe('processing');
    expect(prismaMocks.outboxEvent.createMany).toHaveBeenCalled();
  });

  it('keeps task execution non-blocking when task workflow shadow claim fails', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'pending',
        refinementVersionId: null,
        currentJobId: null,
        createdAt: new Date(),
        startedAt: null,
      },
    ];
    stateMachineMocks.claimWorkflowStep.mockRejectedValueOnce(new Error('workflow unavailable'));

    const result = await processTask(
      makeTaskJob({
        task_row_id: TASK_ROW_IDS[0]!,
        taskId: 'market_intelligence',
        task_name: 'Market Intelligence',
        assigned_agent: 'market_intelligence_agent',
      }),
    );

    expect(result).toMatchObject({
      status: 'completed',
      project_outcome: 'synthesis_enqueued',
    });
    expect(callExpertAgentMock).toHaveBeenCalled();
  });

  it('keeps quality gate non-blocking when quality workflow shadow claim fails', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'pending',
        refinementVersionId: null,
        currentJobId: null,
        createdAt: new Date(),
        startedAt: null,
      },
    ];
    stateMachineMocks.claimWorkflowStep
      .mockResolvedValueOnce({ claimed: true, stepId: 'task-step', attemptsMade: 1 })
      .mockRejectedValueOnce(new Error('quality workflow unavailable'));

    const result = await processTask(
      makeTaskJob({
        task_row_id: TASK_ROW_IDS[0]!,
        taskId: 'market_intelligence',
        task_name: 'Market Intelligence',
        assigned_agent: 'market_intelligence_agent',
      }),
    );

    expect(result).toMatchObject({
      status: 'completed',
      project_outcome: 'synthesis_enqueued',
    });
    expect(taskRows[0]).toMatchObject({ status: 'completed' });
  });

  it('keeps task completion non-blocking when workflow shadow transition fails', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'pending',
        refinementVersionId: null,
        currentJobId: null,
        createdAt: new Date(),
        startedAt: null,
      },
    ];
    stateMachineMocks.transitionWorkflowStep.mockRejectedValueOnce(
      new Error('workflow transition unavailable'),
    );

    const result = await processTask(
      makeTaskJob({
        task_row_id: TASK_ROW_IDS[0]!,
        taskId: 'market_intelligence',
        task_name: 'Market Intelligence',
        assigned_agent: 'market_intelligence_agent',
      }),
    );

    expect(result).toMatchObject({
      status: 'completed',
      project_outcome: 'synthesis_enqueued',
    });
  });

  it('keeps task fan-in non-blocking when workflow aggregate shadow update fails', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'pending',
        refinementVersionId: null,
        currentJobId: null,
        createdAt: new Date(),
        startedAt: null,
      },
    ];
    prismaMocks.researchWorkflow.updateMany.mockRejectedValueOnce(
      new Error('aggregate workflow unavailable'),
    );

    const result = await processTask(
      makeTaskJob({
        task_row_id: TASK_ROW_IDS[0]!,
        taskId: 'market_intelligence',
        task_name: 'Market Intelligence',
        assigned_agent: 'market_intelligence_agent',
      }),
    );

    expect(result).toMatchObject({
      status: 'completed',
      project_outcome: 'synthesis_enqueued',
    });
  });

  it('keeps quality rerun retryable when workflow shadow transition fails', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'pending',
        refinementVersionId: null,
        currentJobId: null,
        createdAt: new Date(),
        startedAt: null,
      },
    ];
    scoreOutputMock.mockReturnValueOnce({
      score: 0.1,
      belowThreshold: true,
      features: {
        length_score: 0,
        completeness_score: 1,
        placeholder_score: 0,
        citation_score: 0,
        structure_score: 0,
      },
    });
    stateMachineMocks.transitionWorkflowStep.mockRejectedValueOnce(
      new Error('quality workflow transition unavailable'),
    );

    await expect(
      processTask(
        makeTaskJob({
          task_row_id: TASK_ROW_IDS[0]!,
          taskId: 'market_intelligence',
          task_name: 'Market Intelligence',
          assigned_agent: 'market_intelligence_agent',
        }),
      ),
    ).rejects.toThrow('Quality score 0.100 below threshold');

    expect(taskRows[0]).toMatchObject({
      status: 'pending',
      markdownReport: null,
    });
  });

  it('keeps synthesis non-blocking when synthesis workflow shadow claim fails', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'completed',
        refinementVersionId: null,
        resultData: getLLMResponseFixture('validOutput').agentResult!.result_data,
        markdownReport: getLLMResponseFixture('validOutput').agentResult!.markdown_report,
      },
    ];
    stateMachineMocks.claimWorkflowStep.mockRejectedValueOnce(new Error('workflow unavailable'));

    const result = await processSynthesis(
      makeSynthesisJob({
        job_id: `synthesis-${PROJECT_ID}`,
        correlation_id: CORRELATION_ID,
        research_project_id: PROJECT_ID,
        report_version_number: 1,
      }),
    );

    expect(result).toEqual({
      research_project_id: PROJECT_ID,
      report_version_id: REPORT_VERSION_ID,
      status: 'synthesized',
    });
    expect(callIntegrationAIMock).toHaveBeenCalledWith(PROJECT_ID);
  });

  it('keeps synthesis non-blocking when PDF workflow shadow creation fails', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'completed',
        refinementVersionId: null,
        resultData: getLLMResponseFixture('validOutput').agentResult!.result_data,
        markdownReport: getLLMResponseFixture('validOutput').agentResult!.markdown_report,
      },
    ];
    stateMachineMocks.ensureWorkflowStep.mockRejectedValueOnce(
      new Error('pdf workflow unavailable'),
    );

    const result = await processSynthesis(
      makeSynthesisJob({
        job_id: `synthesis-${PROJECT_ID}`,
        correlation_id: CORRELATION_ID,
        research_project_id: PROJECT_ID,
        report_version_number: 1,
      }),
    );

    expect(result).toEqual({
      research_project_id: PROJECT_ID,
      report_version_id: REPORT_VERSION_ID,
      status: 'synthesized',
    });
    expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: `pdf-${PROJECT_ID}-v1` },
      }),
    );
  });

  it('keeps synthesis non-blocking when synthesis workflow shadow completion fails', async () => {
    projectStatus = 'processing';
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'completed',
        refinementVersionId: null,
        resultData: getLLMResponseFixture('validOutput').agentResult!.result_data,
        markdownReport: getLLMResponseFixture('validOutput').agentResult!.markdown_report,
      },
    ];
    stateMachineMocks.transitionWorkflowStep.mockRejectedValueOnce(
      new Error('synthesis workflow transition unavailable'),
    );

    const result = await processSynthesis(
      makeSynthesisJob({
        job_id: `synthesis-${PROJECT_ID}`,
        correlation_id: CORRELATION_ID,
        research_project_id: PROJECT_ID,
        report_version_number: 1,
      }),
    );

    expect(result).toEqual({
      research_project_id: PROJECT_ID,
      report_version_id: REPORT_VERSION_ID,
      status: 'synthesized',
    });
    expect(projectStatus).toBe('rendering');
  });

  it('skips submission in cutover mode when the submission step is not claimable', async () => {
    mockWorkflowFlags.WORKFLOW_CUTOVER = true;
    stateMachineMocks.claimWorkflowStep.mockResolvedValueOnce({
      claimed: false,
      reason: 'terminal_status',
      status: 'completed',
    });

    const result = await processSubmission(makeSubmissionJob());

    expect(result.status).toBe('workflow_step_not_claimed');
    expect(callProjectManagerAIMock).not.toHaveBeenCalled();
  });

  it('skips task execution in cutover mode when the task step is not claimable', async () => {
    mockWorkflowFlags.WORKFLOW_CUTOVER = true;
    const task = {
      task_row_id: TASK_ROW_IDS[0]!,
      taskId: 'market_intelligence',
      task_name: 'Market Intelligence',
      assigned_agent: 'market_intelligence_agent',
    };
    stateMachineMocks.claimWorkflowStep.mockResolvedValueOnce({
      claimed: false,
      reason: 'lost_cas',
      status: 'processing',
    });

    const result = await processTask(makeTaskJob(task));

    expect(result).toMatchObject({ status: 'workflow_step_not_claimed', skipped: true });
    expect(callExpertAgentMock).not.toHaveBeenCalled();
  });

  it('skips synthesis in cutover mode when the synthesis step is not claimable', async () => {
    mockWorkflowFlags.WORKFLOW_CUTOVER = true;
    stateMachineMocks.claimWorkflowStep.mockResolvedValueOnce({
      claimed: false,
      reason: 'terminal_status',
      status: 'completed',
    });

    const result = await processSynthesis(makeSynthesisJob({
      job_id: `synthesis-${PROJECT_ID}`,
      correlation_id: CORRELATION_ID,
      research_project_id: PROJECT_ID,
      report_version_number: 1,
    }));

    expect(result).toEqual({
      research_project_id: PROJECT_ID,
      status: 'workflow_step_not_claimed',
    });
    expect(callIntegrationAIMock).not.toHaveBeenCalled();
  });

  it('keeps low-quality task output out of synthesis until a rerun passes the gate', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());
    const firstTask = submissionResult.tasks[0]!;

    scoreOutputMock
      .mockReturnValueOnce({
        score: 0.11,
        belowThreshold: true,
        features: {
          length_score: 0,
          completeness_score: 1,
          placeholder_score: 0,
          citation_score: 0,
          structure_score: 0,
        },
      })
      .mockReturnValue({
        score: 0.94,
        belowThreshold: false,
        features: {
          length_score: 1,
          completeness_score: 1,
          placeholder_score: 1,
          citation_score: 0.8,
          structure_score: 0.9,
        },
      });

    await expect(processTask(makeTaskJob(firstTask))).rejects.toThrow(
      'Quality score 0.110 below threshold',
    );

    expect(taskRows.find((task) => task.id === firstTask.task_row_id)).toMatchObject({
      status: 'pending',
      markdownReport: null,
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);

    const retryResult = await processTask(makeTaskJob(firstTask));

    expect(retryResult).toMatchObject({
      status: 'completed',
      project_outcome: 'waiting',
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);
  });

  it('fails repeated low-quality task output after the attempt cap', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());
    const firstTask = submissionResult.tasks[0]!;

    scoreOutputMock.mockReturnValue({
      score: 0.09,
      belowThreshold: true,
      features: {
        length_score: 0,
        completeness_score: 1,
        placeholder_score: 0,
        citation_score: 0,
        structure_score: 0,
      },
    });
    stateMachineMocks.claimOrReclaimTask.mockImplementationOnce((_prisma, taskRowId) => {
      const task = taskRows.find((row) => row.id === taskRowId);
      if (task) {
        task.status = 'processing';
      }
      return Promise.resolve({ claimed: true, attemptsMade: 5 });
    });

    const result = await processTask(
      makeTaskJob(firstTask, { attemptsMade: 4, opts: { attempts: 5 } }),
    );

    expect(result).toMatchObject({
      status: 'failed',
      project_outcome: 'waiting',
    });
    expect(taskRows.find((task) => task.id === firstTask.task_row_id)).toMatchObject({
      status: 'failed',
      markdownReport: null,
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);
  });

  it('bounds a provider timeout storm without enqueueing synthesis before a terminal task outcome', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());
    const firstTask = submissionResult.tasks[0]!;
    const providerStormResult = {
      success: false,
      result_data: { error: 'All providers failed' },
      markdown_report: '## Error',
      error: {
        code: 'LLM_ALL_PROVIDERS_FAILED',
        message: 'All providers failed during provider storm',
        retryable: true,
      },
    };

    callExpertAgentMock.mockResolvedValue(providerStormResult);
    stateMachineMocks.claimOrReclaimTask
      .mockImplementationOnce((_prisma, taskRowId) => {
        const task = taskRows.find((row) => row.id === taskRowId);
        if (task) task.status = 'processing';
        return Promise.resolve({ claimed: true, attemptsMade: 1 });
      })
      .mockImplementationOnce((_prisma, taskRowId) => {
        const task = taskRows.find((row) => row.id === taskRowId);
        if (task) task.status = 'processing';
        return Promise.resolve({ claimed: true, attemptsMade: 2 });
      })
      .mockImplementationOnce((_prisma, taskRowId) => {
        const task = taskRows.find((row) => row.id === taskRowId);
        if (task) task.status = 'processing';
        return Promise.resolve({ claimed: true, attemptsMade: 5 });
      });

    await expect(
      processTask(makeTaskJob(firstTask, { attemptsMade: 0, opts: { attempts: 5 } })),
    ).rejects.toThrow('All providers failed during provider storm');
    await expect(
      processTask(makeTaskJob(firstTask, { attemptsMade: 1, opts: { attempts: 5 } })),
    ).rejects.toThrow('All providers failed during provider storm');

    expect(taskRows.find((task) => task.id === firstTask.task_row_id)).toMatchObject({
      status: 'pending',
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);

    const finalAttemptResult = await processTask(
      makeTaskJob(firstTask, { attemptsMade: 4, opts: { attempts: 5 } }),
    );

    expect(finalAttemptResult).toMatchObject({
      status: 'failed',
      project_outcome: 'waiting',
    });
    expect(callExpertAgentMock).toHaveBeenCalledTimes(3);
    expect(taskRows.find((task) => task.id === firstTask.task_row_id)).toMatchObject({
      status: 'failed',
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);
  });

  it('recovers from a worker crash after task claim without orphaning the task', async () => {
    taskRows = [
      {
        id: TASK_ROW_IDS[0]!,
        researchProjectId: PROJECT_ID,
        taskId: 'market_intelligence',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'pending',
        refinementVersionId: null,
        currentJobId: null,
        createdAt: new Date(),
        startedAt: null,
      },
    ];
    callExpertAgentMock.mockRejectedValueOnce(new Error('worker crashed after task claim'));

    await expect(
      processTask(
        makeTaskJob({
          task_row_id: TASK_ROW_IDS[0]!,
          taskId: 'market_intelligence',
          task_name: 'Market Intelligence',
          assigned_agent: 'market_intelligence_agent',
        }),
      ),
    ).rejects.toThrow('worker crashed after task claim');

    expect(taskRows[0]).toMatchObject({
      status: 'pending',
    });
    expect(
      prismaMocks.outboxEvent.upsert.mock.calls.some(
        (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
      ),
    ).toBe(false);

    const retryResult = await processTask(
      makeTaskJob({
        task_row_id: TASK_ROW_IDS[0]!,
        taskId: 'market_intelligence',
        task_name: 'Market Intelligence',
        assigned_agent: 'market_intelligence_agent',
      }, { attemptsMade: 1 }),
    );

    expect(retryResult).toMatchObject({
      status: 'completed',
      project_outcome: 'synthesis_enqueued',
    });
    expect(taskRows[0]).toMatchObject({
      status: 'completed',
    });
    expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: `synthesis-${PROJECT_ID}` },
      }),
    );
  });

  it('recovers missing synthesis enqueue after task completion through the watchdog path', async () => {
    projectStatus = 'processing';
    taskRows = PM_TASKS.map((task, index) => ({
      id: TASK_ROW_IDS[index]!,
      researchProjectId: PROJECT_ID,
      taskId: task.task_id,
      taskName: task.task_name,
      assignedAgent: task.assigned_agent,
      status: 'completed',
      refinementVersionId: null,
      resultData: getLLMResponseFixture('validOutput').agentResult!.result_data,
      markdownReport: getLLMResponseFixture('validOutput').agentResult!.markdown_report,
      currentJobId: null,
      createdAt: new Date(),
      startedAt: null,
    }));
    prismaMocks.researchProject.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: PROJECT_ID, status: 'processing' }])
      .mockResolvedValue([]);

    const result = await processWatchdog({ id: 'watchdog-step-18-missing-synthesis' } as any);

    expect(result.recovered).toBeGreaterThanOrEqual(1);
    expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          idempotencyKey: expect.stringMatching(
            new RegExp(`^watchdog:synthesis:${PROJECT_ID}:`),
          ),
        },
        create: expect.objectContaining({
          payload: expect.objectContaining({
            queueName: 'research-synthesis',
            jobName: 'synthesize-report',
            data: expect.objectContaining({
              research_project_id: PROJECT_ID,
              report_version_number: 1,
            }),
            options: expect.objectContaining({
              jobId: expect.stringMatching(
                new RegExp(`^watchdog-synthesis-synthesis-${PROJECT_ID}-`),
              ),
            }),
          }),
        }),
      }),
    );
  });

  it('fails synthesis retryably when report write succeeds but PDF outbox creation fails', async () => {
    const submissionResult = await processSubmission(makeSubmissionJob());
    await processTask(makeTaskJob(submissionResult.tasks[0]!));
    await processTask(makeTaskJob(submissionResult.tasks[1]!));
    const synthesisEvent = prismaMocks.outboxEvent.upsert.mock.calls.find(
      (call: any[]) => call[0].where?.idempotencyKey === `synthesis-${PROJECT_ID}`,
    )?.[0].create;

    prismaMocks.outboxEvent.upsert.mockClear();
    prismaMocks.outboxEvent.upsert.mockRejectedValueOnce(new Error('Redis enqueue intent unavailable'));

    await expect(
      processSynthesis(makeSynthesisJob(synthesisEvent.payload.data, { attemptsMade: 0 })),
    ).rejects.toThrow('Redis enqueue intent unavailable');

    expect(prismaMocks.reportVersion.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          researchProjectId: PROJECT_ID,
          versionNumber: 1,
        }),
      }),
    );
    expect(prismaMocks.reportVersion.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          researchProjectId: PROJECT_ID,
          versionNumber: 1,
        },
        data: { status: 'failed' },
      }),
    );
    expect(stateMachineMocks.transitionWorkflowStep).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      'synthesis',
      'initial-v1',
      'processing',
      'pending',
      expect.objectContaining({
        failureCode: 'synthesis_failed',
        failureMessage: 'Redis enqueue intent unavailable',
      }),
    );
    expect(projectStatus).toBe('synthesizing');
  });
});
