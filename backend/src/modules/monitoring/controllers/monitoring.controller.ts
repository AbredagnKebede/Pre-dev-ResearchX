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
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { MonitoringService } from '../services/monitoring.service';
import {
  MonitoringAlertsQueryDto,
  MonitoringConfigDto,
  PaginatedAlertsDto,
  UpdateMonitoringPreferencesDto,
} from '../dto/monitoring.dto';

@Controller('research/:id/monitoring')
@UseGuards(JwtAuthGuard)
export class MonitoringController {
  constructor(private readonly monitoringService: MonitoringService) {}

  @Post('enable')
  async enableMonitoring(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: MonitoringConfigDto,
  ) {
    return this.monitoringService.enableMonitoring(researchProjectId, userId, dto);
  }

  @Put('preferences')
  async updatePreferences(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateMonitoringPreferencesDto,
  ) {
    return this.monitoringService.updatePreferences(researchProjectId, userId, dto);
  }

  @Delete('disable')
  @HttpCode(HttpStatus.OK)
  async disableMonitoring(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
  ): Promise<{ success: true }> {
    await this.monitoringService.disableMonitoring(researchProjectId, userId);
    return { success: true };
  }

  @Get('alerts')
  async getAlerts(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Query() query: MonitoringAlertsQueryDto,
  ): Promise<PaginatedAlertsDto> {
    return this.monitoringService.getAlerts(
      researchProjectId,
      userId,
      query.page,
      query.limit,
      { severity: query.severity, isRead: query.isRead },
    );
  }

  @Put('alerts/:alertId/read')
  @HttpCode(HttpStatus.OK)
  async markAlertAsRead(
    @Param('id') researchProjectId: string,
    @Param('alertId') alertId: string,
    @CurrentUser('id') userId: string,
  ): Promise<{ success: true }> {
    await this.monitoringService.markAlertAsRead(researchProjectId, alertId, userId);
    return { success: true };
  }
}
