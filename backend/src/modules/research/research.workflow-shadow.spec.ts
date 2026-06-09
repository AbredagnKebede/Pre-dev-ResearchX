// Exercises the Step-12 WORKFLOW_SHADOW fire-and-forget block in submitResearch,
// which only runs when the feature flag is enabled.
jest.mock('../../common/feature-flags', () => ({
  BACKEND_FLAGS: { WORKFLOW_SHADOW: true, PER_SECTION_RETRY: false },
}));

import { ResearchService } from './research.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ResearchQueue } from '../../common/queues/research.queue';
import { ExportsQueue } from '../../common/queues/exports.queue';
import { RetentionQueue } from '../../common/queues/retention.queue';
import { RefinementService } from './services/refinement.service';
import { VectorCleanupService } from './services/vector-cleanup.service';
import { S3Service } from '../../common/s3/s3.service';
import { RetryRateLimiter } from './services/retry-rate-limiter.service';
import { SafetyService } from '../ai/safety/safety.service';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';
import { UsageCounterService } from '../billing/services/usage-counter.service';
import { SubmitResearchDto } from './dto/submit-research.dto';

const flush = () => new Promise(resolve => setImmediate(resolve));

function buildPrisma() {
  const tx = {
    researchProject: {
      create: jest.fn().mockResolvedValue({
        id: 'proj-1',
        title: 'T',
        status: 'submitted',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      }),
    },
    activityLog: {
      create: jest.fn().mockResolvedValue({
        id: 'a-1',
        action: 'project_submitted',
        details: {},
        createdAt: new Date(),
        user: null,
      }),
    },
    outboxEvent: { upsert: jest.fn().mockResolvedValue({}) },
  };
  return {
    $transaction: jest.fn(async (cb: (c: typeof tx) => Promise<unknown>) =>
      cb(tx)
    ),
    researchWorkflow: { upsert: jest.fn().mockResolvedValue({ id: 'wf-1' }) },
    workflowStep: { upsert: jest.fn().mockResolvedValue({ id: 'ws-1' }) },
  };
}

function buildService(prisma: ReturnType<typeof buildPrisma>) {
  const safety = {
    checkResearchInput: jest.fn(payload => ({
      action: 'allow',
      sanitized: payload,
      metadata: { action: 'allow', findings: [] },
    })),
  };
  const usage = {
    claimResearchSubmission: jest.fn().mockResolvedValue(undefined),
  };
  return new ResearchService(
    prisma as unknown as PrismaService,
    {} as unknown as ResearchQueue,
    {} as unknown as ExportsQueue,
    {} as unknown as RetentionQueue,
    {} as unknown as RefinementService,
    {} as unknown as VectorCleanupService,
    {} as unknown as S3Service,
    {} as unknown as RetryRateLimiter,
    safety as unknown as SafetyService,
    {} as unknown as ResearchProjectAccessService,
    usage as unknown as UsageCounterService
  );
}

const dto = {
  title: 'T',
  description: 'D',
} as SubmitResearchDto;

describe('ResearchService submitResearch WORKFLOW_SHADOW', () => {
  it('should_upsert_workflow_and_step_shadow_state_when_flag_enabled', async () => {
    const prisma = buildPrisma();
    const service = buildService(prisma);

    await service.submitResearch('user-1', dto);
    await flush();

    expect(prisma.researchWorkflow.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { researchProjectId: 'proj-1' },
      })
    );
    expect(prisma.workflowStep.upsert).toHaveBeenCalled();
  });

  it('should_swallow_shadow_state_errors_without_failing_submission', async () => {
    const prisma = buildPrisma();
    prisma.researchWorkflow.upsert.mockRejectedValue(new Error('shadow down'));
    const service = buildService(prisma);

    const result = await service.submitResearch('user-1', dto);
    await flush();

    expect(result).toMatchObject({ id: 'proj-1', status: 'submitted' });
  });
});
