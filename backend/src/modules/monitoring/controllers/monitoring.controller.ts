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
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { MonitoringService } from '../services/monitoring.service';
import {
  MonitoringConfigDto,
  PaginatedAlertsDto,
} from '../dto/monitoring.dto';

@Controller('api/v1/research/:id/monitoring')
@UseGuards(JwtAuthGuard)
export class MonitoringController {
  constructor(private readonly monitoringService: MonitoringService) {}

  @Post('enable')
  @UseGuards(RolesGuard)
  @Roles('premium', 'enterprise')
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
    @Body() dto: Partial<MonitoringConfigDto>,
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
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('severity') severity?: string,
    @Query('isRead') isRead?: string,
  ): Promise<PaginatedAlertsDto> {
    return this.monitoringService.getAlerts(
      researchProjectId,
      userId,
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : 20,
      {
        severity: severity || undefined,
        isRead: isRead === 'true' ? true : isRead === 'false' ? false : undefined,
      },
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
