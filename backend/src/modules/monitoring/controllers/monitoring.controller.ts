import {
  Controller,
  Post,
  Put,
  Get,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { MonitoringService } from '../services/monitoring.service';
import {
  MonitoringAlertsQueryDto,
  MonitoringConfigDto,
  MonitoringConfigResponseDto,
  MonitoringSuccessResponseDto,
  PaginatedAlertsDto,
  UpdateMonitoringPreferencesDto,
} from '../dto/monitoring.dto';

@ApiTags('Monitoring')
@Controller('research/:id/monitoring')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class MonitoringController {
  constructor(private readonly monitoringService: MonitoringService) {}

  @Get('preferences')
  @ApiOperation({ summary: 'Get saved monitoring configuration for a project' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({
    status: 200,
    description: 'Monitoring configuration',
    type: MonitoringConfigResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Monitoring not enabled for this project',
  })
  async getPreferences(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string
  ) {
    return this.monitoringService.getPreferences(researchProjectId, userId);
  }

  @Post('enable')
  @ApiOperation({ summary: 'Enable monitoring for a research project' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({
    status: 200,
    description: 'Monitoring enabled',
    type: MonitoringConfigResponseDto,
  })
  async enableMonitoring(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: MonitoringConfigDto
  ) {
    return this.monitoringService.enableMonitoring(
      researchProjectId,
      userId,
      dto
    );
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Update monitoring preferences' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({
    status: 200,
    description: 'Monitoring preferences updated',
    type: MonitoringConfigResponseDto,
  })
  async updatePreferences(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateMonitoringPreferencesDto
  ) {
    return this.monitoringService.updatePreferences(
      researchProjectId,
      userId,
      dto
    );
  }

  @Delete('disable')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disable monitoring for a research project' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({ status: 200, type: MonitoringSuccessResponseDto })
  async disableMonitoring(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string
  ): Promise<MonitoringSuccessResponseDto> {
    await this.monitoringService.disableMonitoring(researchProjectId, userId);
    return { success: true };
  }

  @Get('alerts')
  @ApiOperation({ summary: 'List monitoring alerts for a research project' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({ status: 200, type: PaginatedAlertsDto })
  async getAlerts(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Query() query: MonitoringAlertsQueryDto
  ): Promise<PaginatedAlertsDto> {
    return this.monitoringService.getAlerts(
      researchProjectId,
      userId,
      query.page,
      query.limit,
      { severity: query.severity, isRead: query.isRead }
    );
  }

  @Put('alerts/:alertId/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a monitoring alert as read' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiParam({ name: 'alertId', description: 'Monitoring alert ID' })
  @ApiResponse({ status: 200, type: MonitoringSuccessResponseDto })
  async markAlertAsRead(
    @Param('id') researchProjectId: string,
    @Param('alertId') alertId: string,
    @CurrentUser('id') userId: string
  ): Promise<MonitoringSuccessResponseDto> {
    await this.monitoringService.markAlertAsRead(
      researchProjectId,
      alertId,
      userId
    );
    return { success: true };
  }
}
