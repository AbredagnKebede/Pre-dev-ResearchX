// ── Mock layer ───────────────────────────────────────────────────────────

const prismaMocks: any = {
  reportVersion: {
    findUnique: jest.fn(),
    update: jest.fn().mockResolvedValue({}),
  },
  researchProject: { findUnique: jest.fn() },
  attachment: {
    create: jest.fn(),
    update: jest.fn(),
  },
  outboxEvent: {
    upsert: jest.fn().mockResolvedValue({}),
  },
  researchWorkflow: {
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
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

jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('path', () => ({
  ...jest.requireActual('path'),
  resolve: jest.fn((...args: string[]) => args.join('/')),
}));

jest.mock('crypto', () => ({
  createHash: jest.fn().mockReturnValue({
    update: jest.fn().mockReturnValue({
      digest: jest.fn().mockReturnValue('sha256_mock_hash'),
    }),
  }),
}));

const pageMock = {
  setContent: jest.fn().mockResolvedValue(undefined),
  setJavaScriptEnabled: jest.fn().mockResolvedValue(undefined),
  pdf: jest.fn().mockResolvedValue(Buffer.from('fake-pdf-content')),
  close: jest.fn().mockResolvedValue(undefined),
};

const browserMock = {
  newPage: jest.fn().mockResolvedValue(pageMock),
};

jest.mock('../services/browser-pool', () => ({
  getPuppeteerBrowser: jest.fn().mockResolvedValue(browserMock),
}));

jest.mock('@workers/shared/s3', () => ({
  uploadBufferToS3: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@workers/shared/redis', () => ({
  createConnection: jest.fn().mockReturnValue({}),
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
};

jest.mock('@workers/shared/feature-flags', () => ({
  FLAGS: mockWorkflowFlags,
}));

const stateMachineMocks = {
  transitionProject: jest.fn().mockResolvedValue({ transitioned: true }),
  transitionReportVersion: jest.fn().mockResolvedValue({ transitioned: true }),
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
  transitionWorkflowStep: jest.fn().mockResolvedValue({ transitioned: true }),
  heartbeatWorkflowStep: jest.fn().mockResolvedValue({ updated: true }),
  WORKFLOW_STEP_TYPES: {
    PDF: 'pdf',
    EMBEDDINGS: 'embeddings',
  },
};

jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

jest.mock('../../../shared/src/schemas/job-payload.schemas', () => ({
  PdfJobPayloadSchema: {
    parse: jest.fn((data: any) => data),
  },
}));

import { processPdfGeneration } from './pdf-generation.processor';

// ── Helpers ──────────────────────────────────────────────────────────────

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const VERSION_ID = 'b2222222-2222-2222-2222-222222222222';
const ATTACHMENT_ID = 'c3333333-3333-3333-3333-333333333333';
const CORRELATION_ID = 'd4444444-4444-4444-4444-444444444444';

function makeJob(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      research_project_id: PROJECT_ID,
      report_version_id: VERSION_ID,
      ...overrides,
    },
  } as any;
}

function seedHappyPath() {
  prismaMocks.reportVersion.findUnique.mockResolvedValue({
    id: VERSION_ID,
    versionNumber: 1,
    status: 'generating',
    mrpPdfAttachmentId: null,
    markdownContent: '## Test Report\nSome content here.',
  });
  prismaMocks.researchProject.findUnique.mockResolvedValue({
    id: PROJECT_ID,
    title: 'Test Research Project',
  });
  prismaMocks.attachment.create.mockResolvedValue({ id: ATTACHMENT_ID });
  prismaMocks.reportVersion.update.mockResolvedValue({});
}

// ── Tests ────────────────────────────────────────────────────────────────

describe('processPdfGeneration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: true });
    stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: true });
    stateMachineMocks.claimWorkflowStep.mockResolvedValue({ claimed: true, stepId: 'step-1', attemptsMade: 1 });
    stateMachineMocks.ensureWorkflowStep.mockResolvedValue({
      id: 'step-1',
      status: 'pending',
      attemptsMade: 0,
      maxAttempts: 3,
      currentJobId: null,
      lastHeartbeatAt: null,
      version: 0,
    });
    stateMachineMocks.transitionWorkflowStep.mockResolvedValue({ transitioned: true });
    stateMachineMocks.heartbeatWorkflowStep.mockResolvedValue({ updated: true });
    prismaMocks.researchWorkflow.updateMany.mockResolvedValue({ count: 1 });
    mockWorkflowFlags.WORKFLOW_SHADOW = true;
    mockWorkflowFlags.WORKFLOW_CUTOVER = false;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ─── Reference-Only Payload ──────────────────────────────────────────

  describe('Reference-only payload', () => {
    it('fetches markdown from DB, not from job payload', async () => {
      seedHappyPath();

      await processPdfGeneration(makeJob());

      expect(prismaMocks.reportVersion.findUnique).toHaveBeenCalledWith({
        where: { id: VERSION_ID },
        select: expect.objectContaining({ markdownContent: true }),
      });
    });

    it('job payload does not contain markdown_content', async () => {
      seedHappyPath();
      const job = makeJob();

      await processPdfGeneration(job);

      expect(job.data.markdown_content).toBeUndefined();
    });
  });

  // ─── Happy Path ──────────────────────────────────────────────────────

  describe('Happy path', () => {
    beforeEach(() => seedHappyPath());

    it('generates PDF and returns success result', async () => {
      const result = await processPdfGeneration(makeJob());

      expect(result).toMatchObject({
        research_project_id: PROJECT_ID,
        report_version_id: VERSION_ID,
        attachment_id: ATTACHMENT_ID,
        status: 'completed',
      });
    });

    it('creates attachment record in DB', async () => {
      await processPdfGeneration(makeJob());

      expect(prismaMocks.attachment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          researchProjectId: PROJECT_ID,
          kind: 'generated_report',
          contentType: 'application/pdf',
          status: 'completed',
        }),
      });
    });

    it('enqueues embeddings with reference-only payload (no content)', async () => {
      await processPdfGeneration(makeJob({ correlation_id: CORRELATION_ID }));

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idempotencyKey: `embeddings-${PROJECT_ID}-v${VERSION_ID}` },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              queueName: 'embeddings-generate',
              jobName: 'generate-embeddings',
              data: {
                correlationId: CORRELATION_ID,
                researchProjectId: PROJECT_ID,
                reportVersionId: VERSION_ID,
              },
              options: expect.objectContaining({
                attempts: 3,
                jobId: `embeddings-${PROJECT_ID}-v${VERSION_ID}`,
              }),
            }),
          }),
        }),
      );

      // Verify payload does NOT contain content or sections
      const payload = prismaMocks.outboxEvent.upsert.mock.calls[0][0].create.payload.data;
      expect(payload.content).toBeUndefined();
      expect(payload.sections).toBeUndefined();
      expect(payload.markdown_content).toBeUndefined();
    });
  });

  // ─── Guarded State Transitions ───────────────────────────────────────

  describe('Guarded state transitions', () => {
    beforeEach(() => seedHappyPath());

    // Step 6 sub-states wiring: PDF worker now drives the report version from
    // the new pdf_pending state and the project from the new rendering state.
    // The processor falls back to the legacy edges (generating, processing/
    // refining) for in-flight projects started before the migration.
    it('uses transitionReportVersion with pdf_pending → ready (new sub-state path)', async () => {
      await processPdfGeneration(makeJob());

      expect(stateMachineMocks.transitionReportVersion).toHaveBeenCalledWith(
        expect.anything(),
        VERSION_ID,
        'pdf_pending',
        'ready',
      );
    });

    it('falls back to generating → ready when the new pdf_pending edge does not match', async () => {
      stateMachineMocks.transitionReportVersion
        .mockResolvedValueOnce({ transitioned: false })
        .mockResolvedValueOnce({ transitioned: true });

      await processPdfGeneration(makeJob());

      expect(stateMachineMocks.transitionReportVersion).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        VERSION_ID,
        'pdf_pending',
        'ready',
      );
      expect(stateMachineMocks.transitionReportVersion).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        VERSION_ID,
        'generating',
        'ready',
      );
    });

    it('preserves degraded status while writing PDF attachment metadata', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'degraded',
        mrpPdfAttachmentId: null,
        markdownContent: '## Degraded report\nQuality warning remains visible.',
      });

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed_degraded');
      expect(stateMachineMocks.transitionReportVersion).not.toHaveBeenCalled();
      expect(prismaMocks.reportVersion.update).toHaveBeenCalledWith({
        where: { id: VERSION_ID },
        data: expect.objectContaining({
          mrpPdfAttachmentId: ATTACHMENT_ID,
        }),
      });
    });

    it('uses transitionProject with rendering → completed (new sub-state path)', async () => {
      await processPdfGeneration(makeJob());

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'rendering',
        'completed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
    });

    it('writes attachment data only after successful version transition', async () => {
      stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: false });

      await processPdfGeneration(makeJob());

      // If transition failed, attachment metadata should NOT be written
      expect(prismaMocks.reportVersion.update).not.toHaveBeenCalled();
    });

    it('writes attachment data when version transition succeeds', async () => {
      stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: true });

      await processPdfGeneration(makeJob());

      expect(prismaMocks.reportVersion.update).toHaveBeenCalledWith({
        where: { id: VERSION_ID },
        data: expect.objectContaining({
          mrpPdfAttachmentId: ATTACHMENT_ID,
        }),
      });
    });
  });

  // ─── Idempotency ────────────────────────────────────────────────────

  describe('Idempotency', () => {
    it('skips processing when report version is already ready', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'ready',
        mrpPdfAttachmentId: ATTACHMENT_ID,
        markdownContent: '## Already done',
      });

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
      expect(result.attachment_id).toBe(ATTACHMENT_ID);
      expect(browserMock.newPage).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalled();
    });

    it('skips duplicate degraded PDF jobs without changing degraded status', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'degraded',
        mrpPdfAttachmentId: ATTACHMENT_ID,
        markdownContent: '## Already degraded',
      });

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed_degraded');
      expect(result.attachment_id).toBe(ATTACHMENT_ID);
      expect(browserMock.newPage).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionReportVersion).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalled();
    });

    it('updates existing attachment on retry with mrpPdfAttachmentId', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'generating',
        mrpPdfAttachmentId: ATTACHMENT_ID,
        markdownContent: '## Retry scenario',
      });
      prismaMocks.researchProject.findUnique.mockResolvedValue({
        id: PROJECT_ID,
        title: 'Test',
      });
      prismaMocks.attachment.update.mockResolvedValue({ id: ATTACHMENT_ID });

      await processPdfGeneration(makeJob());

      expect(prismaMocks.attachment.update).toHaveBeenCalledWith({
        where: { id: ATTACHMENT_ID },
        data: expect.objectContaining({
          status: 'completed',
          contentType: 'application/pdf',
        }),
      });
      expect(prismaMocks.attachment.create).not.toHaveBeenCalled();
    });
  });

  describe('Workflow-step shadow mode', () => {
    it('continues PDF generation when workflow claim shadow write fails', async () => {
      seedHappyPath();
      stateMachineMocks.claimWorkflowStep.mockRejectedValueOnce(new Error('workflow unavailable'));

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
      expect(pageMock.pdf).toHaveBeenCalled();
    });

    it('continues PDF generation when workflow completion shadow write fails', async () => {
      seedHappyPath();
      stateMachineMocks.transitionWorkflowStep.mockRejectedValueOnce(new Error('workflow transition down'));

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalled();
    });

    it('continues PDF generation when aggregate workflow phase shadow update fails', async () => {
      seedHappyPath();
      prismaMocks.researchWorkflow.updateMany.mockRejectedValueOnce(new Error('workflow phase down'));

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalled();
    });

    it('continues PDF generation when embeddings step shadow creation fails', async () => {
      seedHappyPath();
      stateMachineMocks.ensureWorkflowStep.mockRejectedValueOnce(new Error('workflow step down'));

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalled();
    });

    it('skips PDF generation in cutover mode when workflow step is not claimable', async () => {
      seedHappyPath();
      mockWorkflowFlags.WORKFLOW_CUTOVER = true;
      stateMachineMocks.claimWorkflowStep.mockResolvedValueOnce({
        claimed: false,
        reason: 'terminal_status',
        status: 'completed',
      });

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('workflow_step_not_claimed');
      expect(browserMock.newPage).not.toHaveBeenCalled();
    });
  });

  // ─── Error Paths ─────────────────────────────────────────────────────

  describe('Error paths', () => {
    it('throws when report version not found', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue(null);

      await expect(processPdfGeneration(makeJob())).rejects.toThrow(/not found/);
    });

    it('throws when markdown content is missing', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'generating',
        mrpPdfAttachmentId: null,
        markdownContent: null,
      });

      await expect(processPdfGeneration(makeJob())).rejects.toThrow(/no markdown content/);
    });

    it('uses guarded transitions on failure path', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'generating',
        mrpPdfAttachmentId: null,
        markdownContent: '## Test',
      });
      prismaMocks.researchProject.findUnique.mockResolvedValue(null);

      await expect(processPdfGeneration(makeJob())).rejects.toThrow(/not found/);

      expect(stateMachineMocks.transitionReportVersion).toHaveBeenCalledWith(
        expect.anything(),
        VERSION_ID,
        'generating',
        'failed',
      );
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        ['processing', 'refining'],
        'failed',
      );
    });

    it('does not throw secondary error if failure transitions fail', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'generating',
        mrpPdfAttachmentId: null,
        markdownContent: '## Test',
      });
      prismaMocks.researchProject.findUnique.mockResolvedValue(null);

      stateMachineMocks.transitionReportVersion.mockRejectedValue(
        new Error('DB down'),
      );

      // Primary error should still propagate, not the secondary one
      await expect(processPdfGeneration(makeJob())).rejects.toThrow(/not found/);
    });
  });

  describe('HTML injection hardening', () => {
    it('escapes untrusted markdown and title, and disables JS before rendering', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'generating',
        mrpPdfAttachmentId: null,
        markdownContent: '# Heading\n<script>fetch("https://evil.test")</script>',
      });
      prismaMocks.researchProject.findUnique.mockResolvedValue({
        id: PROJECT_ID,
        title: 'Project <img src=x onerror=alert(1)>',
      });
      prismaMocks.attachment.create.mockResolvedValue({ id: ATTACHMENT_ID });
      prismaMocks.reportVersion.update.mockResolvedValue({});

      await processPdfGeneration(makeJob());

      const renderedHtml = pageMock.setContent.mock.calls[0][0] as string;
      // The intended markdown heading still renders as a real tag...
      expect(renderedHtml).toContain('<h1>Heading</h1>');
      // ...but injected script/img markup is inert (escaped), and the title is escaped.
      expect(renderedHtml).not.toContain('<script>');
      expect(renderedHtml).toContain('&lt;script&gt;');
      expect(renderedHtml).not.toContain('onerror=alert(1)>');
      expect(renderedHtml).toContain('&lt;img src=x onerror=alert(1)&gt;');
      // JS is disabled before content is set (defense in depth).
      expect(pageMock.setJavaScriptEnabled).toHaveBeenCalledWith(false);
    });
  });

  describe('Branch coverage', () => {
    it('skips workflow-step bookkeeping when both flags are off', async () => {
      mockWorkflowFlags.WORKFLOW_SHADOW = false;
      mockWorkflowFlags.WORKFLOW_CUTOVER = false;
      seedHappyPath();
      prismaMocks.attachment.create.mockResolvedValue({ id: ATTACHMENT_ID });

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
      expect(stateMachineMocks.claimWorkflowStep).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionWorkflowStep).not.toHaveBeenCalled();
    });

    it('updates the existing attachment on a retry instead of creating a new one', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        versionNumber: 1,
        status: 'generating',
        mrpPdfAttachmentId: ATTACHMENT_ID,
        markdownContent: '## Retry render',
      });
      prismaMocks.researchProject.findUnique.mockResolvedValue({ id: PROJECT_ID, title: 'T' });
      prismaMocks.attachment.update.mockResolvedValue({ id: ATTACHMENT_ID });
      prismaMocks.reportVersion.update.mockResolvedValue({});

      await processPdfGeneration(makeJob());

      expect(prismaMocks.attachment.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: ATTACHMENT_ID } }),
      );
      expect(prismaMocks.attachment.create).not.toHaveBeenCalled();
    });

    it('falls back to legacy state transitions when sub-state transitions do not apply', async () => {
      seedHappyPath();
      prismaMocks.attachment.create.mockResolvedValue({ id: ATTACHMENT_ID });
      stateMachineMocks.transitionReportVersion
        .mockResolvedValueOnce({ transitioned: false }) // pdf_pending -> ready
        .mockResolvedValueOnce({ transitioned: true }); // generating -> ready (fallback)
      stateMachineMocks.transitionProject
        .mockResolvedValueOnce({ transitioned: false }) // rendering -> completed
        .mockResolvedValueOnce({ transitioned: true }); // processing/refining -> completed (fallback)

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
      expect(stateMachineMocks.transitionReportVersion).toHaveBeenCalledTimes(2);
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledTimes(2);
    });

    it('continues when the workflow completed-phase update fails in shadow mode', async () => {
      seedHappyPath();
      prismaMocks.attachment.create.mockResolvedValue({ id: ATTACHMENT_ID });
      prismaMocks.researchWorkflow.updateMany.mockRejectedValue(new Error('wf down'));

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
    });

    it('still completes when closing the Puppeteer page fails', async () => {
      seedHappyPath();
      prismaMocks.attachment.create.mockResolvedValue({ id: ATTACHMENT_ID });
      pageMock.close.mockRejectedValueOnce(new Error('page close failed'));

      const result = await processPdfGeneration(makeJob());

      expect(result.status).toBe('completed');
    });
  });
});
