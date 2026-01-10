import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ResearchService } from './research.service';
import { SubmitResearchDto } from './dto/submit-research.dto';
import { RefineResearchDto } from './dto/refine-research.dto';
import { RefineResearchResponseDto } from './dto/refine-research-response.dto';
import { ResearchProjectResponseDto, ResearchStatusResponseDto, ResearchListResponseDto, AvailableSectionsResponseDto } from './dto/research-response.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { S3Service } from '../../common/s3/s3.service';
import { PrismaService } from '../../common/prisma/prisma.service';

@ApiTags('Research')
@Controller('research')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ResearchController {
  constructor(
    private researchService: ResearchService,
    private s3Service: S3Service,
    private prisma: PrismaService,
  ) {}

  @Post('submit')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit a new research project' })
  @ApiResponse({
    status: 201,
    description: 'Research project submitted successfully',
    type: ResearchProjectResponseDto,
  })
  async submitResearch(
    @CurrentUser('sub') userId: string,
    @Body() dto: SubmitResearchDto,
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
    @CurrentUser('sub') userId: string,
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
    @Param('id') researchId: string,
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
    @Param('id') researchId: string,
  ): Promise<ResearchStatusResponseDto> {
    return this.researchService.getResearchStatus(researchId, userId);
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Get download URL for research report PDF' })
  @ApiResponse({
    status: 200,
    description: 'Presigned download URL',
  })
  async downloadResearch(
    @CurrentUser('sub') userId: string,
    @Param('id') researchId: string,
  ) {
    // Verify user owns the project
    const project = await this.prisma.researchProject.findFirst({
      where: {
        id: researchId,
        ownerId: userId,
      },
      include: {
        reportVersions: {
          where: {
            status: 'ready',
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
      throw new Error('Research project not found');
    }

    const latestVersion = project.reportVersions[0];
    if (!latestVersion || !latestVersion.mrpPdfAttachment) {
      throw new Error('Report not ready for download');
    }

    // Generate presigned URL
    const downloadUrl = await this.s3Service.getPresignedUrl(
      latestVersion.mrpPdfAttachment.s3Key,
      86400, // 24 hours
    );

    return {
      download_url: downloadUrl,
      expires_in: 86400,
      file_name: latestVersion.mrpPdfAttachment.fileName,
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
    @Param('id') researchId: string,
  ): Promise<AvailableSectionsResponseDto> {
    return this.researchService.getAvailableSectionsForRefinement(researchId, userId);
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
    @Body() dto: RefineResearchDto,
  ): Promise<RefineResearchResponseDto> {
    return this.researchService.refineResearch(userId, researchId, dto);
  }
}

