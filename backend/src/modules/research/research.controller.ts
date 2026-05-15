import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ParseIntPipe,
  DefaultValuePipe,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { ResearchService } from './research.service';
import { SubmitResearchDto } from './dto/submit-research.dto';
import { RefineResearchDto } from './dto/refine-research.dto';
import { RefineResearchResponseDto } from './dto/refine-research-response.dto';
import {
  ResearchProjectResponseDto,
  ResearchStatusResponseDto,
  ResearchListResponseDto,
  AvailableSectionsResponseDto,
  VersionHistoryResponseDto,
  RollbackResponseDto,
  ExportResponseDto,
  ExportDownloadResponseDto,
  DeleteResearchResponseDto,
  RetryPdfGenerationResponseDto,
  ResearchDownloadResponseDto,
} from './dto/research-response.dto';
import { RollbackResearchDto } from './dto/rollback-research.dto';
import { ExportResearchDto } from './dto/export-research.dto';
import { RetryPdfGenerationDto } from './dto/retry-pdf-generation.dto';
import { RetryTaskResponseDto } from './dto/retry-task.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { S3Service } from '../../common/s3/s3.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TierEnforcementGuard } from '../billing/guards/tier-enforcement.guard';
import { UsageLimitGuard } from '../billing/guards/usage-limit.guard';
import { RequireTier } from '../billing/decorators/require-tier.decorator';
import { CheckResearchLimit } from '../billing/decorators/check-research-limit.decorator';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';

@ApiTags('Research')
@Controller('research')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ResearchController {
  constructor(
    private researchService: ResearchService,
    private s3Service: S3Service,
    private prisma: PrismaService,
    private accessService: ResearchProjectAccessService,
  ) {}

  @Post('submit')
  @UseGuards(TierEnforcementGuard, UsageLimitGuard)
  @RequireTier('basic', 'premium', 'enterprise')
  @CheckResearchLimit()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit a new research project' })
  @ApiResponse({
    status: 201,
    description: 'Research project submitted successfully',
    type: ResearchProjectResponseDto,
  })
  async submitResearch(
    @CurrentUser('sub') userId: string,
    @Body() dto: SubmitResearchDto
  ): Promise<ResearchProjectResponseDto> {
    return this.researchService.submitResearch(userId, dto);
  }

  @Get('list')
  @ApiOperation({ summary: 'Get list of research projects for current user' })
  @ApiResponse({
    status: 200,
    description: 'List of research projects',
    type: ResearchListResponseDto,
  })
  async listResearch(
    @CurrentUser('sub') userId: string
  ): Promise<ResearchListResponseDto> {
    const projects = await this.researchService.listResearchProjects(userId);
    return { projects };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get research project details' })
  @ApiResponse({
    status: 200,
    description: 'Research project details',
  })
  async getResearch(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string
  ) {
    return this.researchService.getResearchById(researchId, userId);
  }

  @Get(':id/status')
  @ApiOperation({ summary: 'Get research project status' })
  @ApiResponse({
    status: 200,
    description: 'Research project status',
    type: ResearchStatusResponseDto,
  })
  async getResearchStatus(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string
  ): Promise<ResearchStatusResponseDto> {
    return this.researchService.getResearchStatus(researchId, userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Delete a research project' })
  @ApiResponse({
    status: 202,
    description: 'Research project deletion queued successfully',
    type: DeleteResearchResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Only project owners can delete projects',
  })
  @ApiResponse({ status: 404, description: 'Research project not found' })
  async deleteResearch(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string
  ): Promise<DeleteResearchResponseDto> {
    return this.researchService.deleteResearchProject(researchId, userId);
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Get download URL for research report PDF' })
  @ApiResponse({
    status: 200,
    description: 'Presigned download URL',
    type: ResearchDownloadResponseDto,
  })
  async downloadResearch(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string
  ): Promise<ResearchDownloadResponseDto> {
    await this.accessService.assertCanDownloadReport(researchId, userId);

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

    const latestVersion = project.reportVersions[0];
    if (!latestVersion || !latestVersion.mrpPdfAttachment) {
      throw new BadRequestException('Report not ready for download');
    }

    // Generate presigned URL
    const downloadUrl = await this.s3Service.getPresignedUrl(
      latestVersion.mrpPdfAttachment.s3Key,
      86400 // 24 hours
    );
    const safetyMetadata = latestVersion.safetyMetadata;
    const synthesisQuality =
      safetyMetadata &&
      typeof safetyMetadata === 'object' &&
      'synthesis_quality' in safetyMetadata
        ? safetyMetadata.synthesis_quality
        : null;

    return {
      download_url: downloadUrl,
      expires_in: 86400,
      file_name: latestVersion.mrpPdfAttachment.fileName,
      report_version_id: latestVersion.id,
      version_number: latestVersion.versionNumber,
      report_status: latestVersion.status as 'ready' | 'degraded',
      synthesis_quality: synthesisQuality,
    };
  }

  @Get(':id/available-sections')
  @ApiOperation({ summary: 'Get available sections/tasks that can be refined' })
  @ApiResponse({
    status: 200,
    description: 'List of available sections for refinement',
    type: AvailableSectionsResponseDto,
  })
  async getAvailableSections(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string
  ): Promise<AvailableSectionsResponseDto> {
    return this.researchService.getAvailableSectionsForRefinement(
      researchId,
      userId
    );
  }

  @Post(':id/refine')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Refine specific sections of a research report' })
  @ApiResponse({
    status: 202,
    description: 'Refinement request queued successfully',
    type: RefineResearchResponseDto,
  })
  async refineResearch(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string,
    @Body() dto: RefineResearchDto
  ): Promise<RefineResearchResponseDto> {
    return this.researchService.refineResearch(userId, researchId, dto);
  }

  @Get(':id/versions')
  @ApiOperation({ summary: 'Get version history for a research project' })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number (1-indexed, default: 1)',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Items per page (default: 20, max: 100)',
    example: 20,
  })
  @ApiResponse({
    status: 200,
    description: 'List of report versions with pagination',
    type: VersionHistoryResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Research project not found',
  })
  @ApiResponse({
    status: 403,
    description: 'User does not have access to this research project',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid pagination parameters',
  })
  async getVersionHistory(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number
  ): Promise<VersionHistoryResponseDto> {
    return this.researchService.getVersionHistory(
      researchId,
      userId,
      page,
      limit
    );
  }

  @Post(':id/rollback')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Rollback to a previous report version' })
  @ApiResponse({
    status: 202,
    description: 'Rollback completed successfully - new version created',
    type: RollbackResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid request - missing version identifier, invalid target version, or trying to rollback to current version',
  })
  @ApiResponse({
    status: 403,
    description:
      'User is not a project owner - only owners can perform rollback',
  })
  @ApiResponse({
    status: 404,
    description: 'Research project or target version not found',
  })
  @ApiResponse({
    status: 500,
    description:
      'Internal server error - S3 file retrieval or database operation failed',
  })
  async rollbackResearch(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string,
    @Body() dto: RollbackResearchDto
  ): Promise<RollbackResponseDto> {
    return this.researchService.rollbackToVersion(
      researchId,
      dto.target_version_number,
      dto.target_version_id,
      userId
    );
  }

  /**
   * Step 12 — Per-Section Retry endpoint.
   * Retries a single failed research task in place. See the service-level
   * comment on `retrySingleTask` for the full guardrail list.
   */
  @Post(':id/tasks/:taskRowId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Retry a single failed research task (per-section retry)',
  })
  @ApiResponse({
    status: 202,
    description: 'Retry job queued successfully',
    type: RetryTaskResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Task not eligible for retry (wrong status, attempts exhausted, or budget exceeded)',
  })
  @ApiResponse({
    status: 403,
    description: 'User does not have access to this research project',
  })
  @ApiResponse({
    status: 404,
    description: 'Research project or task not found',
  })
  @ApiResponse({ status: 409, description: 'Task state changed concurrently' })
  @ApiResponse({
    status: 429,
    description:
      'Retry rate limit hit — see retry_after_seconds in response body',
  })
  @ApiResponse({
    status: 501,
    description: 'Per-section retry feature flag is OFF',
  })
  async retrySingleTask(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string,
    @Param('taskRowId') taskRowId: string
  ): Promise<RetryTaskResponseDto> {
    return this.researchService.retrySingleTask(researchId, taskRowId, userId);
  }

  @Post(':id/retry-pdf')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Retry PDF generation for a failed report version' })
  @ApiResponse({
    status: 202,
    description: 'PDF retry queued successfully',
    type: RetryPdfGenerationResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Version is not eligible for PDF retry',
  })
  @ApiResponse({
    status: 403,
    description: 'User does not have access to this research project',
  })
  @ApiResponse({
    status: 404,
    description: 'Research project or failed version not found',
  })
  async retryPdfGeneration(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string,
    @Body() dto: RetryPdfGenerationDto
  ): Promise<RetryPdfGenerationResponseDto> {
    return this.researchService.retryPdfGeneration(researchId, userId, dto);
  }

  @Post(':id/export')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Request export generation for a research report' })
  @ApiResponse({
    status: 202,
    description: 'Export generation queued successfully',
    type: ExportResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid format or version not ready for export',
  })
  @ApiResponse({
    status: 403,
    description: 'User does not have access to this research project',
  })
  @ApiResponse({
    status: 404,
    description: 'Research project or version not found',
  })
  async requestExport(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string,
    @Body() dto: ExportResearchDto
  ): Promise<ExportResponseDto> {
    return this.researchService.requestExport(researchId, userId, dto);
  }

  @Get(':id/exports/:exportId/download')
  @ApiOperation({ summary: 'Get presigned download URL for an export' })
  @ApiResponse({
    status: 200,
    description: 'Presigned download URL',
    type: ExportDownloadResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'User does not have access to this research project',
  })
  @ApiResponse({
    status: 404,
    description: 'Export not found',
  })
  async downloadExport(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string,
    @Param('exportId') exportId: string
  ): Promise<ExportDownloadResponseDto> {
    return this.researchService.getExportDownloadUrl(
      researchId,
      exportId,
      userId
    );
  }
}
