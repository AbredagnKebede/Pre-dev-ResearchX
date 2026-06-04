import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { RbacService } from '../services/rbac.service';
import { PaginatedActivityResponseDto } from '../dto/activity/paginated-activity-response.dto';
import { ActivityQueryDto } from '../dto/activity/activity-query.dto';

@ApiTags('Activity')
@Controller('research')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ActivityController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbacService: RbacService
  ) {}

  @Get(':id/activity')
  @ApiOperation({ summary: 'Get activity feed for a research project' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({
    name: 'action',
    required: false,
    type: String,
    example: 'commented',
  })
  @ApiResponse({
    status: 200,
    description: 'Activity feed',
    type: PaginatedActivityResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Research project not found' })
  async getActivity(
    @Param('id', ParseUUIDPipe) researchProjectId: string,
    @Query() query: ActivityQueryDto,
    @CurrentUser('sub') userId?: string
  ): Promise<PaginatedActivityResponseDto> {
    await this.rbacService.checkMinimumRole(
      researchProjectId,
      userId!,
      'viewer'
    );

    const pageNum = query.page;
    const limitNum = query.limit;
    const skip = (pageNum - 1) * limitNum;

    const where: Prisma.ActivityLogWhereInput = {
      researchProjectId,
    };

    if (query.action) {
      where.action = query.action;
    }

    const [activities, total] = await Promise.all([
      this.prisma.activityLog.findMany({
        where,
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
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: limitNum,
      }),
      this.prisma.activityLog.count({ where }),
    ]);

    return {
      data: activities.map(activity => ({
        id: activity.id,
        action: activity.action,
        details: activity.details as Record<string, unknown>,
        created_at: activity.createdAt.toISOString(),
        user: activity.user
          ? {
              id: activity.user.id,
              name:
                `${activity.user.firstName || ''} ${activity.user.lastName || ''}`.trim() ||
                null,
              email: activity.user.email,
            }
          : null,
      })),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
      },
    };
  }
}
