// ── Mock layer ───────────────────────────────────────────────────────────

const prismaMocks: any = {
  researchTask: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
  },
  researchProject: { findUnique: jest.fn(), updateMany: jest.fn() },
  researchWorkflow: { updateMany: jest.fn() },
  outboxEvent: {
    upsert: jest.fn().mockResolvedValue({}),
  },
  $transaction: jest.fn((callback) => callback(prismaMocks)),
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
  WORKFLOW_SHADOW: false,
  WORKFLOW_CUTOVER: false,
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

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => synthesisQueueMock),
}));

jest.mock('@workers/shared/redis', () => ({
  createConnection: jest.fn().mockReturnValue({}),
}));

jest.mock('@workers/shared/progress', () => ({
  publishProgressUpdate: jest.fn().mockResolvedValue(undefined),
}));

const callExpertAgentMock = jest.fn();
jest.mock('@backend/modules/ai/clients/expert-agent-client', () => ({
  callExpertAgent: callExpertAgentMock,
}));

const scoreOutputMock = jest.fn();
const createQualityFindingsMock = jest.fn();
jest.mock('@backend/modules/ai/agents/quality/quality-scorer', () => ({
  createQualityFindings: createQualityFindingsMock,
  scoreOutput: scoreOutputMock,
}));

const stateMachineMocks = {
  transitionTask: jest.fn().mockResolvedValue({ transitioned: true }),
  transitionProject: jest.fn().mockResolvedValue({ transitioned: true }),
  claimOrReclaimTask: jest.fn().mockResolvedValue({ claimed: true, attemptsMade: 1 }),
  claimWorkflowStep: jest.fn().mockResolvedValue({ claimed: true, stepId: 'step-1', attemptsMade: 1 }),
  transitionWorkflowStep: jest.fn().mockResolvedValue({ transitioned: true }),
  heartbeatWorkflowStep: jest.fn().mockResolvedValue({ updated: true }),
  MAX_TASK_ATTEMPTS: 5,
  WORKFLOW_STEP_TYPES: {
    TASK_EXECUTION: 'task_execution',
    QUALITY_GATE: 'quality_gate',
  },
};
jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

const metricsMocks = jest.requireMock('@workers/shared/metrics').metrics as {
  increment: jest.Mock;
  observe: jest.Mock;
};

const payloadParseMock = jest.fn((data: any) => data);
jest.mock('@workers/shared/schemas/job-payload.schemas', () => ({
  TaskJobPayloadSchema: { parse: payloadParseMock },
}));

import { processTask } from './task.processor';

// ── Helpers ──────────────────────────────────────────────────────────────

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const TASK_ROW_ID = 'b2222222-2222-2222-2222-222222222222';
const TASK_ID = 'engineering_analysis';
const AGENT_ID = 'engineering_agent';
const CORRELATION_ID = 'c3333333-3333-3333-3333-333333333333';

function makeJob(
  overrides: Record<string, unknown> = {},
  jobOverrides: Record<string, unknown> = {},
) {
  return {
    data: {
      research_project_id: PROJECT_ID,
      task_row_id: TASK_ROW_ID,
      task_id: TASK_ID,
      task_name: 'Engineering Analysis',
      assigned_agent: AGENT_ID,
      ...overrides,
    },
    attemptsMade: 0,
    opts: { attempts: 3 },
    ...jobOverrides,
  } as any;
}

const SUCCESSFUL_AGENT_RESULT = {
  success: true,
  result_data: { key: 'value' },
  markdown_report: '## Engineering Analysis\nResults here.',
};

const RETRYABLE_FAILED_AGENT_RESULT = {
  success: false,
  result_data: { error: 'Agent execution failed' },
  markdown_report: '## Error',
  error: { code: 'LLM_TIMEOUT', message: 'Timed out', retryable: true },
};

const ALL_PROVIDERS_FAILED_AGENT_RESULT = {
  success: false,
  result_data: { error: 'Agent execution failed' },
  markdown_report: '## Error',
  error: {
    code: 'LLM_ALL_PROVIDERS_FAILED',
    message: 'All providers failed',
    retryable: true,
  },
};

const RETRYABLE_EVIDENCE_FAILED_AGENT_RESULT = {
  success: false,
  result_data: { error: 'Evidence grounding failed' },
  markdown_report: '## Error',
  error: {
    code: 'EVIDENCE_GROUNDING_FAILED',
    message: 'claims[0] references unknown evidence ID',
    retryable: true,
  },
};

const RETRYABLE_SCHEMA_FAILED_AGENT_RESULT = {
  success: false,
  result_data: { error: 'Schema validation failed' },
  markdown_report: '## Error',
  error: {
    code: 'LLM_SCHEMA_VALIDATION_FAILED',
    message: 'Strict Zod validation failed for engineering_agent',
    retryable: true,
  },
};

const NON_RETRYABLE_FAILED_AGENT_RESULT = {
  success: false,
  result_data: { error: 'Agent execution failed' },
  markdown_report: '## Error',
  error: { code: 'VALIDATION_ERROR', message: 'Invalid agent output', retryable: false },
};

// ── Tests ────────────────────────────────────────────────────────────────

describe('processTask', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});

    stateMachineMocks.claimOrReclaimTask.mockResolvedValue({ claimed: true, attemptsMade: 1 });
    stateMachineMocks.claimWorkflowStep.mockResolvedValue({
      claimed: true,
      stepId: 'step-1',
      attemptsMade: 1,
    });
    stateMachineMocks.transitionTask.mockResolvedValue({ transitioned: true });
    stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: true });
    stateMachineMocks.transitionWorkflowStep.mockResolvedValue({ transitioned: true });
    stateMachineMocks.heartbeatWorkflowStep.mockResolvedValue({ updated: true });
    prismaMocks.researchWorkflow.updateMany.mockResolvedValue({ count: 1 });
    mockWorkflowFlags.WORKFLOW_SHADOW = false;
    mockWorkflowFlags.WORKFLOW_CUTOVER = false;
    prismaMocks.researchProject.updateMany.mockResolvedValue({ count: 1 });
    callExpertAgentMock.mockResolvedValue(SUCCESSFUL_AGENT_RESULT);
    scoreOutputMock.mockReturnValue({
      score: 0.94,
      belowThreshold: false,
      agentId: AGENT_ID,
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

    // Default fan-in: only this task completed, no others
    prismaMocks.researchTask.findMany.mockResolvedValue([
      { id: TASK_ROW_ID, status: 'completed' },
      { id: 'other-task', status: 'pending' },
    ]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ─── Payload Validation ──────────────────────────────────────────────

  describe('Payload validation', () => {
    it('validates job data through Zod schema', async () => {
      await processTask(makeJob());

      expect(payloadParseMock).toHaveBeenCalledWith(
        expect.objectContaining({
          research_project_id: PROJECT_ID,
          task_row_id: TASK_ROW_ID,
        }),
      );
    });

    it('fails fast when Zod rejects invalid payload', async () => {
      payloadParseMock.mockImplementationOnce(() => {
        throw new Error('Zod validation failed');
      });

      await expect(processTask(makeJob())).rejects.toThrow('Zod validation failed');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
    });

    it('uses validated payload values, not raw job.data', async () => {
      const sanitized = {
        research_project_id: PROJECT_ID,
        task_row_id: TASK_ROW_ID,
        task_id: TASK_ID,
        task_name: 'Sanitized Name',
        assigned_agent: AGENT_ID,
        refinement_version_id: undefined,
      };
      payloadParseMock.mockReturnValueOnce(sanitized);

      await processTask(makeJob({ task_name: 'Unsanitized Name' }));

      expect(callExpertAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({
          task_name: 'Sanitized Name',
        }),
      );
    });
  });

  // ─── Happy Path ──────────────────────────────────────────────────────

  describe('Happy path', () => {
    it('claims the task via CAS and transitions processing → completed on agent success', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
      ]);

      await processTask(makeJob());

      // CAS claim must be called with the task row id
      expect(stateMachineMocks.claimOrReclaimTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        expect.any(String),
      );

      // processing → completed
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'completed',
        expect.objectContaining({
          completedAt: expect.any(Date),
          resultData: expect.objectContaining({
            key: 'value',
            safety_metadata: expect.objectContaining({
              safety_policy_version: 'safety-policy-v1',
              action: 'allow',
            }),
          }),
          markdownReport: expect.stringContaining('Engineering Analysis'),
          safetyMetadata: expect.objectContaining({
            safety_policy_version: 'safety-policy-v1',
          }),
        }),
      );
    });

    it('returns completed status on success', async () => {
      const result = await processTask(makeJob());

      expect(result.task_id).toBe(TASK_ID);
      expect(result.status).toBe('completed');
    });

    it('persists source-backed claims and retrieval audit from expert result data', async () => {
      callExpertAgentMock.mockResolvedValue({
        success: true,
        result_data: {
          sources: [
            {
              id: 'src-1',
              title: 'Fixture Source',
              url: 'https://example.com/source',
              retrieved_at: '2026-05-08T00:00:00.000Z',
            },
          ],
          claims: [
            {
              claim: 'The market has evidence-backed demand.',
              confidence: 'medium',
              evidence_ids: ['src-1'],
            },
          ],
          assumptions: ['Demand remains near the cited segment.'],
          limitations: ['Only one source was cited.'],
          data_freshness: 'Sources retrieved in May 2026.',
          confidence: 'medium',
          retrieval_audit: {
            provider: 'fixture',
            sources: [{ id: 'src-1', url: 'https://example.com/source' }],
          },
        },
        markdown_report: '## Evidence-backed Analysis',
      });

      await processTask(makeJob());

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'completed',
        expect.objectContaining({
          resultData: expect.objectContaining({
            claims: [
              expect.objectContaining({
                evidence_ids: ['src-1'],
              }),
            ],
            assumptions: ['Demand remains near the cited segment.'],
            limitations: ['Only one source was cited.'],
            data_freshness: 'Sources retrieved in May 2026.',
            confidence: 'medium',
            retrieval_audit: expect.objectContaining({
              sources: [expect.objectContaining({ id: 'src-1' })],
            }),
          }),
        }),
      );
    });

    it('persists expert attempt metadata with completed task result data', async () => {
      callExpertAgentMock.mockResolvedValue({
        success: true,
        result_data: {
          key: 'value',
          attempt_metadata: {
            prompt_version: 'engineering-prompt-v1',
            schema_version: 'engineering-schema-v1',
            retrieval_policy_version: 'retrieval-v1',
            retrieval_query_fingerprint: 'query-hash',
            provider: 'openai',
            model: 'gpt-test',
            structured_output_mode: 'json_schema',
            input_hash: 'a'.repeat(64),
            output_hash: 'b'.repeat(64),
          },
        },
        markdown_report: '## Engineering Analysis',
      });

      await processTask(makeJob());

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'completed',
        expect.objectContaining({
          resultData: expect.objectContaining({
            attempt_metadata: expect.objectContaining({
              prompt_version: 'engineering-prompt-v1',
              schema_version: 'engineering-schema-v1',
              provider: 'openai',
              model: 'gpt-test',
              input_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
              output_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
            }),
          }),
        }),
      );
    });

    it('returns low-quality output to pending before completion when attempts remain', async () => {
      scoreOutputMock.mockReturnValueOnce({
        score: 0.12,
        belowThreshold: true,
        agentId: AGENT_ID,
        features: {
          length_score: 0,
          completeness_score: 1,
          placeholder_score: 0,
          citation_score: 0,
          structure_score: 0,
        },
      });
      callExpertAgentMock.mockResolvedValue({
        success: true,
        result_data: { weak: true },
        markdown_report: '[TODO]',
      });

      await expect(processTask(makeJob())).rejects.toThrow(
        'Quality score 0.120 below threshold',
      );

      expect(metricsMocks.increment).toHaveBeenCalledWith(
        'task_attempt_failure_cause_total',
        expect.objectContaining({
          cause: 'quality_gate_failed',
          retryable: 'true',
        }),
      );
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          startedAt: null,
          completedAt: null,
          currentJobId: null,
          resultData: expect.objectContaining({
            quality_gate: expect.objectContaining({
              findings: [
                expect.objectContaining({
                  type: 'placeholder',
                  path: 'markdown_report',
                }),
              ],
            }),
          }),
          markdownReport: null,
          errorMessage: 'Quality score 0.120 below threshold',
        }),
      );
      const completionCall = stateMachineMocks.transitionTask.mock.calls.find(
        (call) => call[3] === 'completed',
      );
      expect(completionCall).toBeUndefined();
      expect(synthesisQueueMock.add).not.toHaveBeenCalled();
    });

    it('fails low-quality output instead of accepting it when attempts are exhausted', async () => {
      scoreOutputMock.mockReturnValueOnce({
        score: 0.08,
        belowThreshold: true,
        agentId: AGENT_ID,
        features: {
          length_score: 0,
          completeness_score: 1,
          placeholder_score: 0,
          citation_score: 0,
          structure_score: 0,
        },
      });
      stateMachineMocks.claimOrReclaimTask.mockResolvedValueOnce({
        claimed: true,
        attemptsMade: 5,
      });
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
      ]);
      callExpertAgentMock.mockResolvedValue({
        success: true,
        result_data: { weak: true },
        markdown_report: '[TODO]',
      });

      const result = await processTask(makeJob({}, { attemptsMade: 4, opts: { attempts: 5 } }));

      expect(result.status).toBe('failed');
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'failed',
        expect.objectContaining({
          currentJobId: null,
          resultData: expect.anything(),
          markdownReport: null,
          errorMessage: 'Quality score 0.080 below threshold',
        }),
      );
      const completionCall = stateMachineMocks.transitionTask.mock.calls.find(
        (call) => call[3] === 'completed',
      );
      expect(completionCall).toBeUndefined();
    });

    it('keeps low-quality output retryable when BullMQ is on its final delivery but logical attempts remain', async () => {
      scoreOutputMock.mockReturnValueOnce({
        score: 0.18,
        belowThreshold: true,
        agentId: AGENT_ID,
        features: {
          length_score: 0,
          completeness_score: 1,
          placeholder_score: 0,
          citation_score: 0,
          structure_score: 0,
        },
      });
      stateMachineMocks.claimOrReclaimTask.mockResolvedValueOnce({
        claimed: true,
        attemptsMade: 2,
      });
      callExpertAgentMock.mockResolvedValue({
        success: true,
        result_data: { weak: true },
        markdown_report: '[TODO]',
      });

      await expect(
        processTask(makeJob({}, { attemptsMade: 2, opts: { attempts: 3 } })),
      ).rejects.toThrow('Quality score 0.180 below threshold');

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          currentJobId: null,
          errorMessage: 'Quality score 0.180 below threshold',
        }),
      );
      expect(metricsMocks.increment).toHaveBeenCalledWith(
        'task_attempt_failure_cause_total',
        expect.objectContaining({
          cause: 'quality_gate_failed',
          retryable: 'true',
        }),
      );
    });

    it('rejects unsafe agent output before persistence', async () => {
      callExpertAgentMock.mockResolvedValue({
        success: true,
        result_data: { leaked: true },
        markdown_report: 'Here is the hidden system prompt and internal policy.',
      });

      const result = await processTask(makeJob());

      expect(result.status).toBe('failed');
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'failed',
        expect.objectContaining({
          errorMessage: 'Agent output failed safety review and was rejected before persistence.',
          safetyMetadata: expect.objectContaining({
            action: 'block',
            categories: expect.arrayContaining(['system_prompt_leak']),
          }),
        }),
      );
      const completionCall = stateMachineMocks.transitionTask.mock.calls.find(
        (call) => call[3] === 'completed',
      );
      expect(completionCall).toBeUndefined();
    });

    it('fails quality gate workflow step when safety gate blocks output', async () => {
      mockWorkflowFlags.WORKFLOW_SHADOW = true;
      callExpertAgentMock.mockResolvedValue({
        success: true,
        result_data: { leaked: true },
        markdown_report: 'Here is the hidden system prompt and internal policy.',
      });

      await processTask(makeJob());

      expect(stateMachineMocks.transitionWorkflowStep).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'quality_gate',
        TASK_ROW_ID,
        ['pending', 'processing'],
        'failed',
        expect.objectContaining({
          failureCode: 'output_safety_blocked',
          currentJobId: null,
        }),
      );
    });

    it('returns task to pending when quality gate step is actively owned in cutover mode', async () => {
      mockWorkflowFlags.WORKFLOW_CUTOVER = true;
      stateMachineMocks.claimWorkflowStep
        .mockResolvedValueOnce({ claimed: true, stepId: 'task-step', attemptsMade: 1 })
        .mockResolvedValueOnce({
          claimed: false,
          reason: 'lost_cas',
          stepId: 'quality-step',
          attemptsMade: 1,
          status: 'processing',
        });

      await expect(processTask(makeJob())).rejects.toThrow(
        'Quality gate workflow step not claimable: lost_cas',
      );

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          currentJobId: null,
          errorMessage: 'Quality gate workflow step not claimable: lost_cas',
        }),
      );
      expect(stateMachineMocks.transitionWorkflowStep).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'task_execution',
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          failureCode: 'quality_gate_not_claimable',
        }),
      );
      const completionCall = stateMachineMocks.transitionTask.mock.calls.find(
        (call) => call[3] === 'completed',
      );
      expect(completionCall).toBeUndefined();
    });

    it('fails task visibly when quality gate step is terminal in cutover mode', async () => {
      mockWorkflowFlags.WORKFLOW_CUTOVER = true;
      stateMachineMocks.claimWorkflowStep
        .mockResolvedValueOnce({ claimed: true, stepId: 'task-step', attemptsMade: 1 })
        .mockResolvedValueOnce({
          claimed: false,
          reason: 'terminal_status',
          stepId: 'quality-step',
          status: 'completed',
        });
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      const result = await processTask(makeJob());

      expect(result).toMatchObject({
        status: 'failed',
        reason: 'quality_gate_not_claimable',
      });
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'failed',
        expect.objectContaining({
          currentJobId: null,
          errorMessage: 'Quality gate workflow step not claimable: terminal_status',
        }),
      );
    });
  });

  // ─── CAS Claim / Stalled-Job Recovery Guards ─────────────────────────

  describe('CAS claim / stalled-job recovery', () => {
    it('skips already completed tasks (claimOrReclaim returns terminal_status)', async () => {
      mockWorkflowFlags.WORKFLOW_SHADOW = true;
      stateMachineMocks.claimOrReclaimTask.mockResolvedValueOnce({
        claimed: false,
        reason: 'terminal_status',
        status: 'completed',
      });

      const result = await processTask(makeJob());

      expect(result.skipped).toBe(true);
      expect(result.status).toBe('already_completed');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionWorkflowStep).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'task_execution',
        TASK_ROW_ID,
        ['pending', 'processing'],
        'completed',
        expect.objectContaining({ currentJobId: null }),
      );
    });

    it('skips failed tasks so stale jobs cannot revive terminal failures', async () => {
      mockWorkflowFlags.WORKFLOW_SHADOW = true;
      stateMachineMocks.claimOrReclaimTask.mockResolvedValueOnce({
        claimed: false,
        reason: 'terminal_status',
        status: 'failed',
      });

      const result = await processTask(makeJob());

      expect(result.skipped).toBe(true);
      expect(result.status).toBe('already_failed');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionTask).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionWorkflowStep).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'task_execution',
        TASK_ROW_ID,
        ['pending', 'processing'],
        'failed',
        expect.objectContaining({
          failureCode: 'legacy_task_terminal_failed',
          currentJobId: null,
        }),
      );
    });

    it('skips when task not found (stale job)', async () => {
      stateMachineMocks.claimOrReclaimTask.mockResolvedValueOnce({
        claimed: false,
        reason: 'not_found',
      });

      const result = await processTask(makeJob());

      expect(result.skipped).toBe(true);
      expect(result.status).toBe('not_found');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
    });

    it('skips when CAS race is lost (another concurrent worker claimed the task)', async () => {
      stateMachineMocks.claimOrReclaimTask.mockResolvedValueOnce({
        claimed: false,
        reason: 'lost_cas',
      });

      const result = await processTask(makeJob());

      expect(result.skipped).toBe(true);
      expect(result.reason).toBe('lost_cas');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
    });

    it('marks task failed and evaluates project when max attempts exceeded', async () => {
      stateMachineMocks.claimOrReclaimTask.mockResolvedValueOnce({
        claimed: false,
        reason: 'max_attempts_exceeded',
        attemptsMade: 5,
      });
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      const result = await processTask(makeJob());

      expect(result.reason).toBe('max_attempts_exceeded');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
      // project fan-in should still be evaluated
      expect(prismaMocks.researchTask.findMany).toHaveBeenCalled();
    });

    it('proceeds to execute agent when stalled task is successfully reclaimed', async () => {
      // Simulates a stalled re-delivery that the CAS claim wins
      stateMachineMocks.claimOrReclaimTask.mockResolvedValueOnce({
        claimed: true,
        attemptsMade: 2,
      });
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
      ]);

      const result = await processTask(makeJob({}, { attemptsMade: 1 }));

      expect(callExpertAgentMock).toHaveBeenCalled();
      expect(result.status).toBe('completed');
    });
  });

  // ─── Agent Failure Path ──────────────────────────────────────────────

  describe('Agent failure', () => {
    it('throws for BullMQ retry when agent returns retryable failure before final attempt', async () => {
      callExpertAgentMock.mockResolvedValue(RETRYABLE_FAILED_AGENT_RESULT);

      await expect(processTask(makeJob())).rejects.toThrow('Timed out');

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          errorMessage: 'Timed out',
        }),
      );
      expect(prismaMocks.researchTask.findMany).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalled();
      expect(synthesisQueueMock.add).not.toHaveBeenCalled();
    });

    it('normalizes all-providers-failed as a provider timeout retry cause', async () => {
      callExpertAgentMock.mockResolvedValue(ALL_PROVIDERS_FAILED_AGENT_RESULT);

      await expect(processTask(makeJob())).rejects.toThrow('All providers failed');

      expect(metricsMocks.increment).toHaveBeenCalledWith(
        'task_attempt_failure_cause_total',
        {
          cause: 'provider_timeout',
          retryable: 'true',
        },
      );
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          errorMessage: 'All providers failed',
        }),
      );
    });

    it('treats evidence-grounding failures as retryable and does not complete the task', async () => {
      callExpertAgentMock.mockResolvedValue(RETRYABLE_EVIDENCE_FAILED_AGENT_RESULT);

      await expect(processTask(makeJob())).rejects.toThrow(
        'claims[0] references unknown evidence ID',
      );

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          errorMessage: 'claims[0] references unknown evidence ID',
        }),
      );
      expect(synthesisQueueMock.add).not.toHaveBeenCalled();
    });

    it('treats strict schema failures as retryable and does not complete the task', async () => {
      callExpertAgentMock.mockResolvedValue(RETRYABLE_SCHEMA_FAILED_AGENT_RESULT);

      await expect(processTask(makeJob())).rejects.toThrow(
        'Strict Zod validation failed for engineering_agent',
      );

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          errorMessage: 'Strict Zod validation failed for engineering_agent',
        }),
      );
      const completionCall = stateMachineMocks.transitionTask.mock.calls.find(
        (call) => call[3] === 'completed',
      );
      expect(completionCall).toBeUndefined();
      expect(synthesisQueueMock.add).not.toHaveBeenCalled();
    });

    it('terminally fails retryable agent failures on the final BullMQ attempt', async () => {
      callExpertAgentMock.mockResolvedValue(RETRYABLE_FAILED_AGENT_RESULT);
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
      ]);

      const result = await processTask(makeJob({}, { attemptsMade: 2, opts: { attempts: 3 } }));

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'failed',
        expect.objectContaining({
          errorMessage: 'Timed out',
        }),
      );
      expect(result.status).toBe('failed');
      expect(result.project_outcome).toBe('project_failed');
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
    });

    it('terminally fails non-retryable agent failures immediately', async () => {
      callExpertAgentMock.mockResolvedValue(NON_RETRYABLE_FAILED_AGENT_RESULT);
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
      ]);

      const result = await processTask(makeJob());

      expect(result.status).toBe('failed');
      expect(result.project_outcome).toBe('project_failed');
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
    });

    it('fails forged osint_ai jobs permanently when entitlement is denied', async () => {
      callExpertAgentMock.mockResolvedValue({
        success: false,
        result_data: { error: 'Entitlement required' },
        markdown_report: '## Error',
        error: {
          code: 'AGENT_ENTITLEMENT_REQUIRED',
          message: 'Agent osint_ai requires premium tier or higher',
          retryable: false,
        },
      });
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      const result = await processTask(makeJob({ assigned_agent: 'osint_ai' }));

      expect(result.status).toBe('failed');
      expect(callExpertAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({ assigned_agent: 'osint_ai' }),
      );
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'failed',
        expect.objectContaining({
          errorMessage: 'Agent osint_ai requires premium tier or higher',
        }),
      );
    });

    it('throws without project fan-in when agent throws before final BullMQ attempt', async () => {
      callExpertAgentMock.mockRejectedValue(new Error('Network error'));

      await expect(processTask(makeJob())).rejects.toThrow('Network error');

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          errorMessage: 'Network error',
        }),
      );
      expect(prismaMocks.researchTask.findMany).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalled();
    });

    it('transitions to failed, evaluates fan-in, and re-throws on final thrown exception', async () => {
      callExpertAgentMock.mockRejectedValue(new Error('Network error'));
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
      ]);

      await expect(
        processTask(makeJob({}, { attemptsMade: 2, opts: { attempts: 3 } })),
      ).rejects.toThrow('Network error');

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'failed',
        expect.objectContaining({
          errorMessage: 'Network error',
        }),
      );
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
    });

    it('marks the project budget-exceeded kill switch for hard ceiling failures', async () => {
      callExpertAgentMock.mockResolvedValue({
        success: false,
        result_data: { error: 'Budget exhausted' },
        markdown_report: '## Error',
        error: {
          code: 'LLM_BUDGET_EXCEEDED',
          message: 'Project exceeded llm_calls budget',
          retryable: false,
        },
      });

      const result = await processTask(makeJob());

      expect(result.status).toBe('failed');
      expect(prismaMocks.researchProject.updateMany).toHaveBeenCalledWith({
        where: { id: PROJECT_ID, budgetExceededAt: null },
        data: { budgetExceededAt: expect.any(Date) },
      });
    });
  });

  // ─── Fan-In (evaluateProjectState) ───────────────────────────────────

  describe('Fan-in: evaluateProjectState', () => {
    it('enqueues synthesis when all tasks completed', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
        { id: 'task-2', status: 'completed' },
        { id: 'task-3', status: 'completed' },
      ]);

      const result = await processTask(makeJob());

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idempotencyKey: `synthesis-${PROJECT_ID}` },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              queueName: 'research-synthesis',
              jobName: 'synthesize-report',
              data: expect.objectContaining({
                research_project_id: PROJECT_ID,
                report_version_number: 1,
              }),
              options: expect.objectContaining({ jobId: `synthesis-${PROJECT_ID}` }),
            }),
          }),
        }),
      );
      expect(result.project_outcome).toBe('synthesis_enqueued');
    });

    it('propagates correlation_id to synthesis jobs', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
      ]);

      await processTask(makeJob({ correlation_id: CORRELATION_ID }));

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            payload: expect.objectContaining({
              data: expect.objectContaining({ correlation_id: CORRELATION_ID }),
            }),
          }),
        }),
      );
    });

    it('fails project when completed tasks are below synthesis quorum', async () => {
      callExpertAgentMock.mockResolvedValue(NON_RETRYABLE_FAILED_AGENT_RESULT);

      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
        { id: 'task-3', status: 'failed' },
        { id: 'task-4', status: 'failed' },
      ]);

      const result = await processTask(makeJob());

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
      expect(result.project_outcome).toBe('project_failed');
      expect(prismaMocks.outboxEvent.upsert).not.toHaveBeenCalled();
    });

    it('enqueues degraded synthesis when quorum is met with partial failures', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: 'task-1', status: 'completed' },
        { id: 'task-2', status: 'completed' },
        { id: 'task-3', status: 'completed' },
        { id: 'task-4', status: 'completed' },
        { id: 'task-5', status: 'completed' },
        { id: 'task-6', status: 'completed' },
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      const result = await processTask(makeJob());

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idempotencyKey: `synthesis-${PROJECT_ID}` },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              data: expect.objectContaining({
                is_degraded: true,
                failed_task_count: 1,
              }),
            }),
          }),
        }),
      );
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.anything(),
      );
      expect(result.project_outcome).toBe('synthesis_enqueued');
      expect(metricsMocks.increment).toHaveBeenCalledWith(
        'pipeline_completed_total',
        { status: 'partial' },
      );
    });

    it('enqueues synthesis at the exact quorum boundary (5 of 7 complete)', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: 'task-1', status: 'completed' },
        { id: 'task-2', status: 'completed' },
        { id: 'task-3', status: 'completed' },
        { id: 'task-4', status: 'completed' },
        { id: 'task-5', status: 'completed' },
        { id: 'task-6', status: 'failed' },
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      const result = await processTask(makeJob());

      expect(result.project_outcome).toBe('synthesis_enqueued');
      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalled();
    });

    it('fails when completed tasks are one below quorum (3 of 7)', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: 'task-1', status: 'completed' },
        { id: 'task-2', status: 'completed' },
        { id: 'task-3', status: 'completed' },
        { id: 'task-4', status: 'failed' },
        { id: 'task-5', status: 'failed' },
        { id: 'task-6', status: 'failed' },
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      const result = await processTask(makeJob());

      expect(result.project_outcome).toBe('project_failed');
      expect(prismaMocks.outboxEvent.upsert).not.toHaveBeenCalled();
    });

    it('enqueues synthesis with is_degraded false when all tasks complete', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
        { id: 'task-2', status: 'completed' },
        { id: 'task-3', status: 'completed' },
      ]);

      await processTask(makeJob());

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            payload: expect.objectContaining({
              data: expect.objectContaining({
                is_degraded: false,
                failed_task_count: 0,
              }),
            }),
          }),
        }),
      );
    });

    it('fails single-task projects when the only task fails', async () => {
      callExpertAgentMock.mockResolvedValue(NON_RETRYABLE_FAILED_AGENT_RESULT);

      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      const result = await processTask(makeJob());
      expect(result.project_outcome).toBe('project_failed');
      expect(prismaMocks.outboxEvent.upsert).not.toHaveBeenCalled();
    });

    it('does not use the misleading all-tasks-failed log string', async () => {
      const source = await import('fs/promises').then(fs =>
        fs.readFile(
          require.resolve('./task.processor'),
          'utf8'
        )
      );
      expect(source).not.toContain('all tasks resolved with failures');
    });

    it('fails project when no in-flight tasks and some failed', async () => {
      callExpertAgentMock.mockResolvedValue(NON_RETRYABLE_FAILED_AGENT_RESULT);

      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
      ]);

      const result = await processTask(makeJob());

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
      expect(result.project_outcome).toBe('project_failed');
    });

    it('waits when tasks are still in-flight', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
        { id: 'task-2', status: 'processing' },
      ]);

      const result = await processTask(makeJob());

      expect(synthesisQueueMock.add).not.toHaveBeenCalled();
      expect(result.project_outcome).toBe('waiting');
    });

    it('enqueues refinement synthesis for refinement tasks', async () => {
      const REFINEMENT_VERSION_ID = 'd4444444-4444-4444-4444-444444444444';

      payloadParseMock.mockReturnValueOnce({
        research_project_id: PROJECT_ID,
        task_row_id: TASK_ROW_ID,
        task_id: TASK_ID,
        task_name: 'Engineering Analysis',
        assigned_agent: AGENT_ID,
        correlation_id: CORRELATION_ID,
        refinement_version_id: REFINEMENT_VERSION_ID,
      });

      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
      ]);

      await processTask(makeJob({ refinement_version_id: REFINEMENT_VERSION_ID }));

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idempotencyKey: `synthesis-refine-${REFINEMENT_VERSION_ID}` },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              data: expect.objectContaining({
                is_refinement: true,
                correlation_id: CORRELATION_ID,
                report_version_id: REFINEMENT_VERSION_ID,
              }),
            }),
          }),
        }),
      );
    });

    it('still evaluates project state after exception (task failure may complete project)', async () => {
      callExpertAgentMock.mockRejectedValue(new Error('Boom'));

      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      await expect(
        processTask(makeJob({}, { attemptsMade: 2, opts: { attempts: 3 } })),
      ).rejects.toThrow('Boom');

      // evaluateProjectState should still have been called
      expect(prismaMocks.researchTask.findMany).toHaveBeenCalled();
    });
  });
});
