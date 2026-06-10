import { GUARDS_METADATA } from '@nestjs/common/constants';
import { MonitoringController } from './monitoring.controller';
import { MonitoringService } from '../services/monitoring.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  MonitoringFrequency,
  MonitoringSeverity,
  PaginatedAlertsDto,
} from '../dto/monitoring.dto';

describe('MonitoringController', () => {
  let monitoringService: {
    enableMonitoring: jest.Mock;
    updatePreferences: jest.Mock;
    getPreferences: jest.Mock;
    disableMonitoring: jest.Mock;
    getAlerts: jest.Mock;
    markAlertAsRead: jest.Mock;
  };
  let controller: MonitoringController;

  beforeEach(() => {
    monitoringService = {
      enableMonitoring: jest.fn(),
      updatePreferences: jest.fn(),
      getPreferences: jest.fn(),
      disableMonitoring: jest.fn().mockResolvedValue(undefined),
      getAlerts: jest.fn(),
      markAlertAsRead: jest.fn().mockResolvedValue(undefined),
    };
    controller = new MonitoringController(
      monitoringService as unknown as MonitoringService
    );
  });

  it('should_forward_get_preferences_to_the_service_when_called', async () => {
    monitoringService.getPreferences.mockResolvedValue({
      id: 'config-1',
      enabled: true,
    });

    await expect(
      controller.getPreferences('project-1', 'viewer-1')
    ).resolves.toMatchObject({ id: 'config-1' });
    expect(monitoringService.getPreferences).toHaveBeenCalledWith(
      'project-1',
      'viewer-1'
    );
  });

  it('should_forward_enable_and_update_payloads_unchanged_when_called', async () => {
    const config = {
      competitors: ['https://example.com'],
      keywords: ['AI'],
      regulatory_jurisdictions: [],
      alert_thresholds: { medium: true },
      frequency: MonitoringFrequency.DAILY,
    };

    await controller.enableMonitoring('project-1', 'editor-1', config);
    await controller.updatePreferences('project-1', 'editor-1', {
      frequency: MonitoringFrequency.WEEKLY,
    });

    expect(monitoringService.enableMonitoring).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      config
    );
    expect(monitoringService.updatePreferences).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      { frequency: MonitoringFrequency.WEEKLY }
    );
  });

  it('should_return_success_envelope_after_disabling_when_called', async () => {
    await expect(
      controller.disableMonitoring('project-1', 'editor-1')
    ).resolves.toEqual({ success: true });
    expect(monitoringService.disableMonitoring).toHaveBeenCalledWith(
      'project-1',
      'editor-1'
    );
  });

  it('should_pass_pagination_and_filters_through_to_get_alerts_when_called', async () => {
    const page = { data: [], pagination: {} } as unknown as PaginatedAlertsDto;
    monitoringService.getAlerts.mockResolvedValue(page);

    await expect(
      controller.getAlerts('project-1', 'viewer-1', {
        page: 2,
        limit: 10,
        severity: MonitoringSeverity.HIGH,
        isRead: false,
      })
    ).resolves.toBe(page);
    expect(monitoringService.getAlerts).toHaveBeenCalledWith(
      'project-1',
      'viewer-1',
      2,
      10,
      { severity: MonitoringSeverity.HIGH, isRead: false }
    );
  });

  it('should_return_success_envelope_after_marking_an_alert_read_when_called', async () => {
    await expect(
      controller.markAlertAsRead('project-1', 'alert-1', 'viewer-1')
    ).resolves.toEqual({ success: true });
    expect(monitoringService.markAlertAsRead).toHaveBeenCalledWith(
      'project-1',
      'alert-1',
      'viewer-1'
    );
  });

  it('should_protect_the_controller_with_the_jwt_auth_guard_at_class_level', () => {
    const guards: unknown[] = Reflect.getMetadata(
      GUARDS_METADATA,
      MonitoringController
    );
    expect(guards).toContain(JwtAuthGuard);
  });
});
