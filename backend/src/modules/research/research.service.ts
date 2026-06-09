import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { ResearchQueue } from '../../common/queues/research.queue';
import { ExportsQueue } from '../../common/queues/exports.queue';
import { RetentionQueue } from '../../common/queues/retention.queue';
import { S3Service } from '../../common/s3/s3.service';
import { SubmitResearchDto } from './dto/submit-research.dto';
import { RefineResearchDto } from './dto/refine-research.dto';
import { ExportResearchDto } from './dto/export-research.dto';
import { RetryPdfGenerationDto } from './dto/retry-pdf-generation.dto';
import { RefinementService } from './services/refinement.service';
import { VectorCleanupService } from './services/vector-cleanup.service';
import { RetryRateLimiter } from './services/retry-rate-limiter.service';
import { BACKEND_FLAGS } from '../../common/feature-flags';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { v4 as uuidv4 } from 'uuid';
import { SafetyService } from '../ai/safety/safety.service';
import { getMaxTaskAttempts } from '../../common/retry/task-attempts.config';
import { QUEUE_NAMES } from '../../common/queues/queue-names';
import {
  buildQueueOutboxPayload,
  createCollaborationOutboxEvent,
  createQueueOutboxEvent,
} from '../../common/outbox/outbox-events';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';
import { UsageCounterService } from '../billing/services/usage-counter.service';

const PDF_JOB_ATTEMPTS = parseInt(process.env.PDF_JOB_ATTEMPTS || '3', 10);
const PDF_JOB_BACKOFF_DELAY_MS = parseInt(
  process.env.PDF_JOB_BACKOFF_DELAY_MS || '10000',
  10
);

const TASK_JOB_ATTEMPTS = parseInt(process.env.TASK_JOB_ATTEMPTS || '3', 10);
const TASK_JOB_BACKOFF_DELAY_MS = parseInt(
  process.env.TASK_JOB_BACKOFF_DELAY_MS || '30000',
  10
);

// Shared with workers/shared so API retry guards and worker CAS claims cannot drift.
const MAX_TASK_ATTEMPTS = getMaxTaskAttempts();

@Injectable()
export class ResearchService {
  private readonly logger = new Logger(ResearchService.name);

  constructor(
    private prisma: PrismaService,
    private researchQueue: ResearchQueue,
    private exportsQueue: ExportsQueue,
    private retentionQueue: RetentionQueue,
    private refinementService: RefinementService,
    private vectorCleanupService: VectorCleanupService,
    private s3Service: S3Service,
    private retryRateLimiter: RetryRateLimiter,
    private safetyService: SafetyService,
    private accessService: ResearchProjectAccessService,
    private usageCounterService: UsageCounterService
  ) {
    void this.researchQueue;
  }

  /**
   * Submit a new research project
   */
  async submitResearch(userId: string, dto: SubmitResearchDto) {
    const correlationId = uuidv4();
    const safetyDecision = this.safetyService.checkResearchInput(dto);
    if (safetyDecision.action === 'block') {
      throw new BadRequestException({
        code: 'RESEARCH_INPUT_SAFETY_BLOCKED',
        message: safetyDecision.userMessage,
        safety_metadata: safetyDecision.metadata,
      });
    }
    const safeDto = safetyDecision.sanitized;

    const submissionJobId = uuidv4();
    const researchProject = await this.prisma.$transaction(async tx => {
      await this.usageCounterService.claimResearchSubmission(userId, tx);

      const project = await tx.researchProject.create({
        data: {
          ownerId: userId,
          title: safeDto.title,
          description: safeDto.description,
          industry: safeDto.industry,
          targetLocations: safeDto.target_locations || [],
          implementationIntent: safeDto.implementation_intent,
          budgetRange: safeDto.budget_range,
          timelineGoal: safeDto.timeline_goal,
          constraints: safeDto.constraints || [],
          status: 'submitted',
          safetyMetadata: safetyDecision.metadata,
        },
      });

      await this.logProjectActivity(
        tx,
        project.id,
        userId,
        'project_submitted',
        {
          status: project.status,
        }
      );

      await createQueueOutboxEvent(tx, {
        idempotencyKey: `submission-${project.id}`,
        aggregateType: 'research_project',
        aggregateId: project.id,
        metadata: { correlation_id: correlationId },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.RESEARCH_SUBMISSIONS,
          'process-submission',
          {
            job_id: submissionJobId,
            correlation_id: correlationId,
            research_project_id: project.id,
          },
          {
            jobId: `submission-${project.id}`,
          }
        ),
      });

      return project;
    });

    // Step 12 — populate workflow shadow state in parallel with submission.
    // Errors here must not fail the existing project/outbox path; cutover is
    // owned by workers after the shadow ledger proves stable.
    if (BACKEND_FLAGS.WORKFLOW_SHADOW) {
      this.prisma.researchWorkflow
        .upsert({
          where: { researchProjectId: researchProject.id },
          create: {
            researchProjectId: researchProject.id,
            phase: 'submitted',
            correlationId,
            totalTasks: 0,
            terminalTasks: 0,
          },
          update: {
            phase: 'submitted',
            correlationId,
          },
          select: { id: true },
        })
        .then(workflow =>
          this.prisma.workflowStep.upsert({
            where: {
              workflowId_stepType_stepKey: {
                workflowId: workflow.id,
                stepType: 'submission',
                stepKey: researchProject.id,
              },
            },
            create: {
              workflowId: workflow.id,
              stepType: 'submission',
              stepKey: researchProject.id,
              status: 'pending',
              maxAttempts: 2,
              currentJobId: `submission-${researchProject.id}`,
              metadata: {
                outbox_idempotency_key: `submission-${researchProject.id}`,
              },
            },
            update: {
              currentJobId: `submission-${researchProject.id}`,
              metadata: {
                outbox_idempotency_key: `submission-${researchProject.id}`,
              },
            },
          })
        )
        .catch(err =>
          this.logger.warn(
            `[Step 12] Failed to create workflow shadow state: ${err instanceof Error ? err.message : String(err)}`
          )
        );
    }

    return {
      id: researchProject.id,
      title: researchProject.title,
      status: researchProject.status,
      created_at: researchProject.createdAt,
    };
  }

  /**
   * Get list of research projects for a user
   */
  async listResearchProjects(userId: string) {
    const projects = await this.prisma.researchProject.findMany({
      where: {
        status: { not: 'deletion_pending' },
        OR: [
          { ownerId: userId },
          {
            teamMembers: {
              some: {
                userId,
                status: 'active',
              },
            },
          },
        ],
      },
      select: {
        id: true,
        title: true,
        status: true,
        createdAt: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return projects.map(project => ({
      id: project.id,
      title: project.title,
      status: project.status,
      created_at: project.createdAt,
    }));
  }

  /**
   * Get research project by ID
   */
  async getResearchById(researchId: string, userId: string) {
    await this.accessService.assertCanReadProject(researchId, userId);

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchId },
      include: {
        reportVersions: {
          where: {
            status: {
              in: ['ready', 'degraded'],
            },
            mrpPdfAttachmentId: {
              not: null,
            },
          },
          orderBy: {
            versionNumber: 'desc',
          },
          take: 1,
          include: {
            mrpPdfAttachment: true,
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    return project;
  }

  /**
   * Get research project status
   */
  async getResearchStatus(researchId: string, userId: string) {
    await this.accessService.assertCanReadProject(researchId, userId);

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchId },
      include: {
        researchTasks: {
          select: {
            status: true,
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    const totalTasks = project.researchTasks.length;
    const completedTasks = project.researchTasks.filter(
      t => t.status === 'completed'
    ).length;
    const progress =
      totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    return {
      research_id: project.id,
      status: project.status,
      progress,
      current_stage: this.getCurrentStage(
        project.status,
        project.researchTasks
      ),
    };
  }

  /**
   * Refine specific sections of a research project
   *
   * Uses a transaction to prevent race conditions when creating new report versions.
   * Ensures atomic version number calculation and creation.
   */
  async refineResearch(
    userId: string,
    researchId: string,
    dto: RefineResearchDto
  ) {
    // 1. Validate research project exists and user has access
    await this.accessService.assertCanRequestRefinement(researchId, userId);
    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchId },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    const refinementSafety = this.safetyService.checkResearchInput({
      title: 'Research refinement request',
      description: dto.instructions,
      constraints: dto.sections,
    });
    if (refinementSafety.action === 'block') {
      throw new BadRequestException({
        code: 'RESEARCH_REFINEMENT_SAFETY_BLOCKED',
        message: refinementSafety.userMessage,
        safety_metadata: refinementSafety.metadata,
      });
    }
    const safeInstructions = refinementSafety.sanitized.description;

    // 2. Identify affected tasks (before transaction to fail fast if invalid)
    const affectedTasks = await this.refinementService.identifyAffectedTasks(
      dto.sections,
      researchId
    );

    if (affectedTasks.length === 0) {
      throw new NotFoundException('No tasks found for the specified sections');
    }

    const jobId = uuidv4();

    // 3. Use transaction to atomically calculate, create new version, and persist queue intent.
    // This prevents race conditions when multiple refine requests come in simultaneously
    let result;
    try {
      result = await this.prisma.$transaction(async tx => {
        // Get base report version (latest or specified) within transaction
        const baseVersion = dto.base_version_number
          ? await tx.reportVersion.findFirst({
              where: {
                researchProjectId: researchId,
                versionNumber: dto.base_version_number,
              },
            })
          : await tx.reportVersion.findFirst({
              where: {
                researchProjectId: researchId,
              },
              orderBy: {
                versionNumber: 'desc',
              },
            });

        if (!baseVersion) {
          throw new NotFoundException(
            `Report version ${dto.base_version_number || 'latest'} not found for this research project`
          );
        }

        if (baseVersion.status !== 'ready') {
          throw new BadRequestException(
            `Cannot refine from version ${baseVersion.versionNumber} - it is not ready (status: ${baseVersion.status})`
          );
        }

        // Get maximum version number atomically to prevent race conditions
        const maxVersion = await tx.reportVersion.aggregate({
          where: {
            researchProjectId: researchId,
          },
          _max: {
            versionNumber: true,
          },
        });

        // Calculate new version number: use max version or project version, whichever is higher
        const currentMaxVersion =
          maxVersion._max.versionNumber ?? project.version ?? 0;
        const newVersionNumber =
          Math.max(currentMaxVersion, baseVersion.versionNumber) + 1;

        // Create new report version record with parent relationship
        // If unique constraint fails, transaction will rollback automatically
        const newReportVersion = await tx.reportVersion.create({
          data: {
            researchProjectId: researchId,
            versionNumber: newVersionNumber,
            parentReportVersionId: baseVersion.id,
            status: 'generating',
            createdBy: userId,
            notes: safeInstructions,
          },
        });

        // Update research project status to 'refining'
        await tx.researchProject.update({
          where: { id: researchId },
          data: {
            status: 'refining',
            version: newVersionNumber,
            safetyMetadata: refinementSafety.metadata,
          },
        });

        await this.logProjectActivity(
          tx,
          researchId,
          userId,
          'refinement_requested',
          {
            report_version_id: newReportVersion.id,
            version_number: newVersionNumber,
            sections: dto.sections,
          }
        );

        await createQueueOutboxEvent(tx, {
          idempotencyKey: `refinement-${researchId}-v${newVersionNumber}`,
          aggregateType: 'report_version',
          aggregateId: newReportVersion.id,
          metadata: { correlation_id: jobId },
          payload: buildQueueOutboxPayload(
            QUEUE_NAMES.RESEARCH_REFINEMENTS,
            'process-refinement',
            {
              job_id: jobId,
              correlation_id: jobId,
              research_project_id: researchId,
              report_version_id: newReportVersion.id,
              base_report_version_id: baseVersion.id,
              sections: dto.sections,
              instructions: safeInstructions,
              affected_tasks: affectedTasks.map(t => ({
                task_id: t.taskId,
                task_name: t.taskName,
                assigned_agent: t.assignedAgent,
                original_task_id: t.originalTaskId,
              })),
            },
            {
              jobId: `refinement-${researchId}-v${newVersionNumber}`,
            }
          ),
        });

        return {
          newReportVersion,
          baseVersion,
          newVersionNumber,
        };
      });
    } catch (error) {
      // Handle unique constraint violation (P2002) as a safety net
      // This should be extremely rare with proper transaction isolation
      if (
        error instanceof PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = error.meta?.target;
        const isVersionNumberConstraint =
          (Array.isArray(target) && target.includes('version_number')) ||
          (typeof target === 'string' && target.includes('version_number'));

        if (isVersionNumberConstraint) {
          throw new ConflictException(
            'A refinement is already in progress for this research project. Please wait for it to complete before requesting another refinement.'
          );
        }
      }
      // Re-throw other errors (including NotFoundException and BadRequestException from transaction)
      throw error;
    }

    // 4. Cleanup old vectors for the base version (before generating new embeddings)
    // This happens outside transaction to avoid long-running operations
    // Cleanup is idempotent and failures are logged but don't block refinement
    try {
      await this.vectorCleanupService.cleanupVectorsForVersion(
        result.baseVersion.id
      );
    } catch (error) {
      // Log error but don't fail refinement - cleanup can be retried later
      // This is non-blocking because we'll generate fresh embeddings for the new version
      this.logger.error(
        `Failed to cleanup vectors for base version ${result.baseVersion.id} before refinement: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }

    // 6. Return response
    return {
      refinement_id: jobId,
      research_project_id: researchId,
      status: 'queued' as const,
      new_version_number: result.newVersionNumber,
      affected_sections: affectedTasks.map(t => t.taskName),
      estimated_completion_seconds: affectedTasks.length * 60, // Rough estimate: 1 minute per section
    };
  }

  /**
   * Get available sections/tasks that can be refined for a research project
   */
  async getAvailableSectionsForRefinement(researchId: string, userId: string) {
    // Validate research project exists and user has access
    await this.accessService.assertCanRequestRefinement(researchId, userId);

    // Get available sections from refinement service
    const availableSections =
      await this.refinementService.getAvailableSections(researchId);

    return {
      research_project_id: researchId,
      available_sections: availableSections.map(section => ({
        section_name: section.taskName,
        task_id: section.taskId,
        assigned_agent: section.assignedAgent,
        completed_at: section.completedAt,
      })),
      total_available: availableSections.length,
    };
  }

  /**
   * Check if user has access to a research project via RBAC
   *
   * User has access if:
   * - They are the project owner, OR
   * - They are an active team member with any role (owner, editor, viewer, commenter)
   *
   * @param researchProjectId - The research project ID
   * @param userId - The user ID to check access for
   * @returns The research project if found and user has access
   * @throws NotFoundException if project doesn't exist
   * @throws ForbiddenException if user doesn't have access
   */
  private async checkProjectAccess(researchProjectId: string, userId: string) {
    await this.accessService.assertCanReadProject(researchProjectId, userId);

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
    });
    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    return project;
  }

  /**
   * Check if user is the project owner
   *
   * User is considered owner if:
   * - They are the direct owner (research_projects.owner_id = userId), OR
   * - They are an active team member with role 'owner'
   *
   * This is stricter than checkProjectAccess - only owners can perform rollback operations.
   *
   * @param researchProjectId - The research project ID
   * @param userId - The user ID to check
   * @returns The research project if found and user is owner
   * @throws NotFoundException if project doesn't exist
   * @throws ForbiddenException if user is not project owner
   */
  private async checkProjectOwner(researchProjectId: string, userId: string) {
    await this.accessService.assertCanDeleteProject(researchProjectId, userId);

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
    });
    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    return project;
  }

  /**
   * Rollback to a previous report version
   *
   * Creates a new version based on a target version, effectively restoring the project
   * to that version's state. Only project owners can perform rollback.
   *
   * Process:
   * 1. Validate user is project owner
   * 2. Find and validate target version
   * 3. Verify target version's PDF attachment exists
   * 4. Create new version in transaction (atomic)
   * 5. Cleanup vectors for previous version
   * 6. Trigger embeddings generation for new version
   *
   * @param researchProjectId - The research project ID
   * @param targetVersionNumber - Optional target version number
   * @param targetVersionId - Optional target version ID (UUID)
   * @param userId - The user ID performing the rollback
   * @returns New version details
   * @throws NotFoundException if project or target version not found
   * @throws ForbiddenException if user is not project owner
   * @throws BadRequestException if target version is invalid
   */
  async rollbackToVersion(
    researchProjectId: string,
    targetVersionNumber: number | undefined,
    targetVersionId: string | undefined,
    userId: string
  ) {
    // Validate at least one identifier is provided
    if (!targetVersionNumber && !targetVersionId) {
      throw new BadRequestException(
        'Either target_version_number or target_version_id must be provided'
      );
    }

    // 1. Validate user is project owner
    const project = await this.checkProjectOwner(researchProjectId, userId);

    // 2. Find target version
    let targetVersion;
    if (targetVersionId) {
      targetVersion = await this.prisma.reportVersion.findFirst({
        where: {
          id: targetVersionId,
          researchProjectId,
        },
        include: {
          mrpPdfAttachment: true,
        },
      });
    } else if (targetVersionNumber) {
      targetVersion = await this.prisma.reportVersion.findFirst({
        where: {
          researchProjectId,
          versionNumber: targetVersionNumber,
        },
        include: {
          mrpPdfAttachment: true,
        },
      });
    }

    if (!targetVersion) {
      throw new NotFoundException(
        `Target version ${targetVersionId || targetVersionNumber} not found for this research project`
      );
    }

    // 3. Validate target version
    if (targetVersion.status !== 'ready') {
      throw new BadRequestException(
        `Cannot rollback to version ${targetVersion.versionNumber} - it is not ready (status: ${targetVersion.status})`
      );
    }

    if (!targetVersion.mrpPdfAttachment) {
      throw new BadRequestException(
        `Cannot rollback to version ${targetVersion.versionNumber} - PDF attachment not found`
      );
    }

    // Verify PDF exists in S3 (validate attachment is accessible)
    try {
      await this.s3Service.getFile(targetVersion.mrpPdfAttachment.s3Key);
    } catch (error) {
      throw new BadRequestException(
        `Cannot rollback to version ${targetVersion.versionNumber} - PDF file not accessible in storage`
      );
    }

    // Get current latest version to check if target is already current
    const latestVersion = await this.prisma.reportVersion.findFirst({
      where: {
        researchProjectId,
      },
      orderBy: {
        versionNumber: 'desc',
      },
    });

    if (latestVersion && latestVersion.id === targetVersion.id) {
      throw new BadRequestException(
        `Cannot rollback to version ${targetVersion.versionNumber} - it is already the current version`
      );
    }

    // 4. Create new version in transaction
    let result;
    try {
      result = await this.prisma.$transaction(async tx => {
        // Get maximum version number atomically
        const maxVersion = await tx.reportVersion.aggregate({
          where: {
            researchProjectId,
          },
          _max: {
            versionNumber: true,
          },
        });

        // Calculate new version number
        const currentMaxVersion =
          maxVersion._max.versionNumber ?? project.version ?? 0;
        const newVersionNumber =
          Math.max(currentMaxVersion, targetVersion.versionNumber) + 1;

        // Create new report version based on target version
        const newReportVersion = await tx.reportVersion.create({
          data: {
            researchProjectId,
            versionNumber: newVersionNumber,
            parentReportVersionId: targetVersion.id,
            status: 'ready',
            createdBy: userId,
            mrpPdfAttachmentId: targetVersion.mrpPdfAttachmentId,
            pageCount: targetVersion.pageCount,
            fileSizeBytes: targetVersion.fileSizeBytes,
            notes: `Rollback to version ${targetVersion.versionNumber}`,
          },
        });

        // Update research project version number
        await tx.researchProject.update({
          where: { id: researchProjectId },
          data: {
            version: newVersionNumber,
          },
        });

        return {
          newReportVersion,
          targetVersion,
          newVersionNumber,
          previousVersionId: latestVersion?.id,
        };
      });
    } catch (error) {
      // Handle unique constraint violation (P2002) as safety net
      if (
        error instanceof PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = error.meta?.target;
        const isVersionNumberConstraint =
          (Array.isArray(target) && target.includes('version_number')) ||
          (typeof target === 'string' && target.includes('version_number'));

        if (isVersionNumberConstraint) {
          throw new ConflictException(
            'A rollback operation is already in progress for this research project. Please wait for it to complete.'
          );
        }
      }
      throw error;
    }

    // 5. Cleanup vectors for previous version (if exists)
    // This happens outside transaction to avoid long-running operations
    // Cleanup is idempotent and failures are logged but don't block rollback
    if (result.previousVersionId) {
      try {
        await this.vectorCleanupService.cleanupVectorsForVersion(
          result.previousVersionId
        );
      } catch (error) {
        // Log error but don't fail rollback - cleanup can be retried later
        this.logger.error(
          `Failed to cleanup vectors for previous version ${result.previousVersionId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    // 6. Note: Embeddings generation is NOT triggered for rollback because:
    // - Rollback creates a new ReportVersion that references the old PDF attachment
    // - We don't have the markdown content available in rollback (it's not stored in DB)
    // - The old version's embeddings remain searchable via the old reportVersionId
    // - If embeddings are needed for the new version, they should be regenerated via
    //   a refinement operation that will trigger PDF generation → embeddings generation
    // TODO: Future enhancement - store markdown content in report_versions table or
    //       extract from PDF to enable embeddings regeneration on rollback

    // 7. Return new version details
    return {
      version_id: result.newReportVersion.id,
      version_number: result.newReportVersion.versionNumber,
      status: result.newReportVersion.status,
      created_at: result.newReportVersion.createdAt,
      parent_report_version_id: result.newReportVersion.parentReportVersionId!,
      research_project_id: researchProjectId,
    };
  }

  /**
   * Get version history for a research project
   *
   * Returns paginated list of all report versions ordered by version number (newest first).
   * User must have at least 'viewer' role (checked via RBAC).
   *
   * @param researchProjectId - The research project ID
   * @param userId - The user ID requesting the history
   * @param page - Page number (1-indexed, default: 1)
   * @param limit - Items per page (default: 20, max: 100)
   * @returns Paginated version history
   */
  async getVersionHistory(
    researchProjectId: string,
    userId: string,
    page: number = 1,
    limit: number = 20
  ) {
    // Validate pagination parameters
    if (page < 1 || !Number.isInteger(page)) {
      throw new BadRequestException('Page must be a positive integer');
    }

    if (limit < 1 || limit > 100 || !Number.isInteger(limit)) {
      throw new BadRequestException(
        'Limit must be an integer between 1 and 100'
      );
    }

    // Check user has access to project (throws NotFoundException or ForbiddenException if not)
    await this.checkProjectAccess(researchProjectId, userId);

    // Calculate pagination
    const skip = (page - 1) * limit;

    // Fetch versions and total count in parallel for efficiency
    const [versions, totalCount] = await Promise.all([
      this.prisma.reportVersion.findMany({
        where: {
          researchProjectId,
        },
        orderBy: {
          versionNumber: 'desc',
        },
        skip,
        take: limit,
        select: {
          id: true,
          versionNumber: true,
          status: true,
          createdAt: true,
          createdBy: true,
          parentReportVersionId: true,
          notes: true,
          pageCount: true,
          fileSizeBytes: true,
        },
      }),
      this.prisma.reportVersion.count({
        where: {
          researchProjectId,
        },
      }),
    ]);

    // Calculate pagination metadata
    const totalPages = Math.ceil(totalCount / limit);

    // Map to response DTO format
    const data = versions.map(version => ({
      version_id: version.id,
      version_number: version.versionNumber,
      status: version.status,
      created_at: version.createdAt,
      created_by: version.createdBy,
      parent_report_version_id: version.parentReportVersionId,
      notes: version.notes,
      page_count: version.pageCount,
      file_size_bytes: version.fileSizeBytes
        ? Number(version.fileSizeBytes)
        : null,
    }));

    return {
      data,
      pagination: {
        page,
        limit,
        total_count: totalCount,
        total_pages: totalPages,
      },
    };
  }

  /**
   * Retry PDF generation for a failed report version.
   *
   * This endpoint is intentionally strict: it only retries failures at the PDF stage
   * where report markdown is already persisted on the target report version.
   */
  async retryPdfGeneration(
    researchProjectId: string,
    userId: string,
    dto: RetryPdfGenerationDto
  ) {
    const project = await this.checkProjectAccess(researchProjectId, userId);

    const reportVersionRetrySelect = {
      id: true,
      researchProjectId: true,
      versionNumber: true,
      status: true,
      mrpPdfAttachmentId: true,
      markdownContent: true,
    } as const;

    const targetVersion = dto.version_number
      ? await this.prisma.reportVersion.findUnique({
          where: {
            researchProjectId_versionNumber: {
              researchProjectId,
              versionNumber: dto.version_number,
            },
          },
          select: reportVersionRetrySelect,
        })
      : await this.prisma.reportVersion.findFirst({
          where: {
            researchProjectId,
            status: 'failed',
          },
          orderBy: {
            versionNumber: 'desc',
          },
          select: reportVersionRetrySelect,
        });

    if (!targetVersion) {
      throw new NotFoundException(
        dto.version_number
          ? `Report version ${dto.version_number} not found for this research project`
          : 'No failed report version found for this research project'
      );
    }

    if (targetVersion.status !== 'failed') {
      throw new BadRequestException(
        `Report version ${targetVersion.versionNumber} is not eligible for retry. Status: ${targetVersion.status}`
      );
    }

    if (targetVersion.mrpPdfAttachmentId) {
      throw new BadRequestException(
        `Report version ${targetVersion.versionNumber} already has a PDF attachment and is not eligible for retry.`
      );
    }

    if (!targetVersion.markdownContent) {
      throw new BadRequestException(
        `Report version ${targetVersion.versionNumber} cannot be retried because markdown content is unavailable. Please re-run refinement to regenerate this version.`
      );
    }

    const failedTaskCount = await this.prisma.researchTask.count({
      where: {
        researchProjectId,
        status: 'failed',
      },
    });

    if (failedTaskCount > 0) {
      throw new BadRequestException(
        'Cannot retry PDF generation because one or more research tasks failed. Resolve upstream task failures and regenerate the report first.'
      );
    }

    const retryJobId = `pdf-retry-${researchProjectId}-v${targetVersion.versionNumber}-${Date.now()}`;
    const retryCorrelationId = uuidv4();
    await this.prisma.$transaction(async tx => {
      await tx.reportVersion.update({
        where: { id: targetVersion.id },
        data: { status: 'generating' },
      });

      if (project.status === 'failed') {
        await tx.researchProject.update({
          where: { id: researchProjectId },
          data: {
            status: 'processing',
            completedAt: null,
          },
        });
      }

      await this.logProjectActivity(
        tx,
        researchProjectId,
        userId,
        'pdf_retry_requested',
        {
          report_version_id: targetVersion.id,
          version_number: targetVersion.versionNumber,
        }
      );

      await createQueueOutboxEvent(tx, {
        idempotencyKey: retryJobId,
        aggregateType: 'report_version',
        aggregateId: targetVersion.id,
        metadata: {
          correlation_id: retryCorrelationId,
          retry_origin: 'pdf_retry_endpoint',
        },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.PDF_GENERATION,
          'generate-pdf',
          {
            job_id: retryCorrelationId,
            correlation_id: retryCorrelationId,
            research_project_id: researchProjectId,
            report_version_id: targetVersion.id,
          },
          {
            jobId: retryJobId,
            attempts: PDF_JOB_ATTEMPTS,
            backoff: {
              type: 'exponential',
              delay: PDF_JOB_BACKOFF_DELAY_MS,
            },
            removeOnComplete: { count: 1000 },
            removeOnFail: { count: 1000 },
          }
        ),
      });
    });

    this.logger.log(
      `Queued PDF retry for project ${researchProjectId}, report version ${targetVersion.id}, job ${retryJobId}`
    );

    return {
      research_project_id: researchProjectId,
      report_version_id: targetVersion.id,
      version_number: targetVersion.versionNumber,
      job_id: retryJobId,
      status: 'queued' as const,
      estimated_completion_seconds: 90,
    };
  }

  /**
   * Request export generation for a research project
   *
   * Validates user access (viewer+ role), resolves version (latest or specific),
   * and queues export generation job.
   *
   * @param researchProjectId - The research project ID
   * @param userId - The user ID requesting the export
   * @param dto - Export request DTO with format and optional version number
   * @returns Export job information with estimated completion time
   * @throws NotFoundException if project or version not found
   * @throws ForbiddenException if user doesn't have access
   * @throws BadRequestException if version is not ready or format is invalid
   */
  async requestExport(
    researchProjectId: string,
    userId: string,
    dto: ExportResearchDto
  ) {
    // Check user has access to project (viewer+ role required)
    await this.checkProjectAccess(researchProjectId, userId);

    // Resolve version - latest if not specified, or specific version
    let reportVersion;
    if (dto.version_number) {
      reportVersion = await this.prisma.reportVersion.findUnique({
        where: {
          researchProjectId_versionNumber: {
            researchProjectId,
            versionNumber: dto.version_number,
          },
        },
      });

      if (!reportVersion) {
        throw new NotFoundException(
          `Report version ${dto.version_number} not found for this research project`
        );
      }
    } else {
      // Get latest version
      reportVersion = await this.prisma.reportVersion.findFirst({
        where: {
          researchProjectId,
        },
        orderBy: {
          versionNumber: 'desc',
        },
      });

      if (!reportVersion) {
        throw new NotFoundException(
          'No report versions found for this research project'
        );
      }
    }

    // Validate version is ready for export
    if (reportVersion.status !== 'ready') {
      throw new BadRequestException(
        `Report version ${reportVersion.versionNumber} is not ready for export. Status: ${reportVersion.status}`
      );
    }

    // Generate export job ID
    const exportId = uuidv4();

    // Enqueue export generation job
    await this.exportsQueue.exportsQueue.add(
      'generate-export',
      {
        research_project_id: researchProjectId,
        report_version_id: reportVersion.id,
        format: dto.format,
        requested_by: userId,
        export_id: exportId,
      },
      {
        jobId: `export-${researchProjectId}-v${reportVersion.versionNumber}-${dto.format}-${exportId}`,
      }
    );

    // Estimate completion time (30-60 seconds for small reports, 2-5 minutes for large)
    // This is a rough estimate - actual time depends on report size and format
    const estimatedCompletionSeconds = 60;

    return {
      export_id: exportId,
      status: 'queued' as const,
      estimated_completion_seconds: estimatedCompletionSeconds,
    };
  }

  /**
   * Get presigned download URL for an export
   *
   * Validates user access and generates a presigned URL for downloading
   * the export file from S3.
   *
   * @param researchProjectId - The research project ID
   * @param exportId - The export ID (attachment ID)
   * @param userId - The user ID requesting the download
   * @returns Presigned download URL with expiration
   * @throws NotFoundException if export not found
   * @throws ForbiddenException if user doesn't have access
   */
  async getExportDownloadUrl(
    researchProjectId: string,
    exportId: string,
    userId: string
  ) {
    // Check user has access to project
    await this.checkProjectAccess(researchProjectId, userId);

    // Find export attachment: worker stores file at exports/{projectId}/{exportId}.{ext},
    // so resolve by id first, then by s3Key prefix so download works even if attachment.id != export_id
    const attachment =
      (await this.prisma.attachment.findFirst({
        where: {
          id: exportId,
          researchProjectId,
          kind: 'export',
        },
      })) ??
      (await this.prisma.attachment.findFirst({
        where: {
          researchProjectId,
          kind: 'export',
          s3Key: { startsWith: `exports/${researchProjectId}/${exportId}.` },
        },
      }));

    if (!attachment) {
      throw new NotFoundException('Export not found');
    }

    // Generate presigned URL (15 minutes expiry)
    const expiresIn = 900; // 15 minutes
    const downloadUrl = await this.s3Service.getPresignedUrl(
      attachment.s3Key,
      expiresIn
    );

    return {
      download_url: downloadUrl,
      expires_in: expiresIn,
    };
  }

  /**
   * Queue deletion for a single research project.
   *
   * The actual deletion is handled by retention worker so artifact cleanup
   * (S3/Pinecone) stays centralized and consistent with retention policies.
   */
  async deleteResearchProject(researchProjectId: string, userId: string) {
    const project = await this.checkProjectOwner(researchProjectId, userId);

    const deletionId = uuidv4();
    await this.prisma.$transaction(async tx => {
      await tx.researchProject.update({
        where: { id: researchProjectId },
        data: { status: 'deletion_pending' },
      });
      await this.logProjectActivity(
        tx,
        researchProjectId,
        userId,
        'project_deletion_requested',
        {
          deletion_id: deletionId,
          previous_status: project.status,
        }
      );
    });

    try {
      await this.retentionQueue.cleanupQueue.add(
        'cleanup-project',
        {
          job_id: deletionId,
          mode: 'project',
          research_project_id: researchProjectId,
          requested_by: userId,
        },
        {
          jobId: `retention-project-delete-${researchProjectId}`,
        }
      );
    } catch (error) {
      await this.prisma.researchProject.update({
        where: { id: researchProjectId },
        data: { status: project.status },
      });
      throw error;
    }

    return {
      deletion_id: deletionId,
      status: 'queued' as const,
      message: 'Research project deletion queued successfully.',
    };
  }

  private async logProjectActivity(
    prisma: Prisma.TransactionClient,
    researchProjectId: string,
    userId: string | null,
    action: string,
    details: Record<string, unknown>
  ): Promise<void> {
    const activityLog = await prisma.activityLog.create({
      data: {
        researchProjectId,
        userId,
        action,
        details: details as Prisma.InputJsonValue,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    await createCollaborationOutboxEvent(prisma, {
      idempotencyKey: `activity-${activityLog.id}-redis`,
      aggregateType: 'activity_log',
      aggregateId: activityLog.id,
      payload: {
        kind: 'redis.publish',
        channel: `collaboration:${researchProjectId}`,
        message: {
          type: 'activity:new',
          research_id: researchProjectId,
          data: {
            id: activityLog.id,
            action: activityLog.action,
            details: activityLog.details,
            created_at: activityLog.createdAt.toISOString(),
            user: activityLog.user
              ? {
                  id: activityLog.user.id,
                  email: activityLog.user.email,
                  name:
                    `${activityLog.user.firstName || ''} ${activityLog.user.lastName || ''}`.trim() ||
                    null,
                }
              : null,
          },
          timestamp: activityLog.createdAt.toISOString(),
        },
      },
    });
  }

  /**
   * Step 12 — Per-Section Retry
   * =====================================================================
   * Re-runs a SINGLE failed research task without rebuilding the whole
   * project decomposition. Distinct from `refineResearch`, which creates a
   * new report version and routes through synthesis. This endpoint targets
   * the recovery flow: "task X timed out / hit a transient provider error,
   * retry it in place."
   *
   * Guardrails (in order of evaluation — each fails fast):
   *   1. Feature flag `RESILIENCE_V1_PER_SECTION_RETRY` must be ON.
   *   2. Project access (owner OR active team member).
   *   3. Task exists and belongs to the project (no cross-project leakage).
   *   4. Task is in `failed` state (the only retryable terminal state for
   *      tasks; `processing` is owned by a worker, `completed` should use
   *      refinement, `pending` is already queued).
   *   5. Project has not exceeded its LLM budget (Step 10) — refusing now
   *      surfaces the cap to the user instead of silently failing inside
   *      the worker.
   *   6. `attemptsMade < MAX_TASK_ATTEMPTS` — poison-task circuit breaker.
   *   7. Rate-limiter allows the retry (per-task cooldown + per-project
   *      sliding window). 429 with `retry_after_seconds` header value.
   *
   * State transition:
   *   `failed` → `pending`, `errorMessage = NULL`, `currentJobId = NULL`,
   *   `version` incremented for CAS. `attemptsMade` is NOT touched here —
   *   the worker increments it via `claimOrReclaimTask`. This keeps a single
   *   source of truth for attempts.
   *
   * Idempotency: BullMQ `jobId` is `task-{rowId}-retry-{attemptsMade}-{ts}`.
   * The timestamp ensures a second click after the cooldown gets a new ID
   * (so BullMQ doesn't dedupe with the previous retry); the per-task
   * cooldown is the actual deduplication mechanism for back-to-back clicks.
   */
  async retrySingleTask(
    researchProjectId: string,
    taskRowId: string,
    userId: string
  ) {
    if (!BACKEND_FLAGS.PER_SECTION_RETRY) {
      throw new HttpException(
        'Per-section retry is not enabled.',
        HttpStatus.NOT_IMPLEMENTED
      );
    }

    await this.checkProjectAccess(researchProjectId, userId);

    const task = await this.prisma.researchTask.findUnique({
      where: { id: taskRowId },
      select: {
        id: true,
        researchProjectId: true,
        taskId: true,
        taskName: true,
        assignedAgent: true,
        status: true,
        attemptsMade: true,
        version: true,
        refinementVersionId: true,
      },
    });

    if (!task || task.researchProjectId !== researchProjectId) {
      throw new NotFoundException('Task not found in this research project');
    }

    if (task.status !== 'failed') {
      throw new BadRequestException(
        `Task ${task.taskId} is not eligible for retry (status: ${task.status}). Only failed tasks can be retried.`
      );
    }

    if (task.attemptsMade >= MAX_TASK_ATTEMPTS) {
      throw new BadRequestException(
        `Task ${task.taskId} has exhausted its retry budget (${task.attemptsMade}/${MAX_TASK_ATTEMPTS} attempts).`
      );
    }

    const projectBudget = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      select: { budgetExceededAt: true },
    });

    if (projectBudget?.budgetExceededAt) {
      throw new BadRequestException(
        'Project has exceeded its LLM execution budget. Retry is unavailable.'
      );
    }

    const limit = await this.retryRateLimiter.tryAcquire(
      researchProjectId,
      taskRowId
    );
    if (!limit.allowed) {
      const retryAfter = limit.retryAfterSeconds ?? 60;
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'Too Many Requests',
          message: `Retry rate limit hit (${limit.reason}). Try again in ${retryAfter}s.`,
          retry_after_seconds: retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    // CAS reset: failed → pending, only if version unchanged. If a worker
    // has reclaimed the task between our SELECT and UPDATE, this no-ops
    // safely and we surface a 409.
    const jobId = `task-${task.id}-retry-${task.attemptsMade}-${Date.now()}`;
    const correlationId = uuidv4();
    await this.prisma.$transaction(async tx => {
      const reset = await tx.researchTask.updateMany({
        where: {
          id: task.id,
          status: 'failed',
          version: task.version,
        },
        data: {
          status: 'pending',
          errorMessage: null,
          currentJobId: null,
          version: { increment: 1 },
        },
      });

      if (reset.count === 0) {
        throw new ConflictException(
          'Task state changed concurrently — refresh and try again.'
        );
      }

      await createQueueOutboxEvent(tx, {
        idempotencyKey: jobId,
        aggregateType: 'research_task',
        aggregateId: task.id,
        metadata: {
          correlation_id: correlationId,
          retry_origin: 'per_section_endpoint',
        },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.RESEARCH_TASKS,
          'process-task',
          {
            job_id: jobId,
            correlation_id: correlationId,
            research_project_id: researchProjectId,
            task_row_id: task.id,
            task_id: task.taskId,
            task_name: task.taskName,
            assigned_agent: task.assignedAgent,
            refinement_version_id: task.refinementVersionId,
            retry_origin: 'per_section_endpoint',
          },
          {
            jobId,
            attempts: TASK_JOB_ATTEMPTS,
            backoff: { type: 'exponential', delay: TASK_JOB_BACKOFF_DELAY_MS },
            removeOnComplete: { count: 50 },
            removeOnFail: { count: 200 },
          }
        ),
      });
    });

    this.logger.log(
      `Per-section retry queued: project=${researchProjectId} task=${task.id} attempt=${task.attemptsMade + 1} job=${jobId}`
    );

    return {
      research_project_id: researchProjectId,
      task_row_id: task.id,
      task_name: task.taskName,
      assigned_agent: task.assignedAgent,
      job_id: jobId,
      status: 'queued' as const,
      attempt_number: task.attemptsMade + 1,
    };
  }

  private getCurrentStage(
    status: string,
    tasks: Array<{ status: string }>
  ): string {
    if (status === 'submitted') return 'Queued';
    if (status === 'processing') {
      const hasCompletedTasks = tasks.some(t => t.status === 'completed');
      return hasCompletedTasks ? 'Processing Tasks' : 'Initializing';
    }
    if (status === 'refining') return 'Refining Report';
    if (status === 'completed') return 'Completed';
    if (status === 'failed') return 'Failed';
    return 'Unknown';
  }
}
