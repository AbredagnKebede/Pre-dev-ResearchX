import { MonitoringController } from './monitoring.controller';
import { MonitoringFrequency } from '../dto/monitoring.dto';

describe('MonitoringController', () => {
  const monitoringService = {
    enableMonitoring: jest.fn(),
    updatePreferences: jest.fn(),
    getPreferences: jest.fn(),
    disableMonitoring: jest.fn(),
    getAlerts: jest.fn(),
    markAlertAsRead: jest.fn(),
  };

  let controller: MonitoringController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new MonitoringController(monitoringService as any);
  });

  it('forwards getPreferences to the service', async () => {
    monitoringService.getPreferences.mockResolvedValue({
      id: 'config-1',
      enabled: true,
    });

    await expect(controller.getPreferences('project-1', 'viewer-1')).resolves.toMatchObject({
      id: 'config-1',
    });
    expect(monitoringService.getPreferences).toHaveBeenCalledWith('project-1', 'viewer-1');
  });

  it('forwards enable and update payloads unchanged', async () => {
    const config = {
      competitors: ['https://example.com'],
      keywords: ['AI'],
      regulatory_jurisdictions: [],
      alert_thresholds: { medium: true },
      frequency: MonitoringFrequency.DAILY,
    };

    await controller.enableMonitoring('project-1', 'editor-1', config);
    await controller.updatePreferences('project-1', 'editor-1', { frequency: MonitoringFrequency.WEEKLY });

    expect(monitoringService.enableMonitoring).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      config,
    );
    expect(monitoringService.updatePreferences).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      { frequency: MonitoringFrequency.WEEKLY },
    );
  });
});
