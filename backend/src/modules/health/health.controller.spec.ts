import { HttpException, HttpStatus } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { DEPENDENCY_STATUS, READINESS_STATUS } from './health.constants';
import { ReadinessResponseDto } from './dto/readiness-response.dto';

describe('HealthController', () => {
  let controller: HealthController;
  let healthService: {
    checkHealth: jest.Mock;
    checkReady: jest.Mock;
  };

  beforeEach(() => {
    healthService = {
      checkHealth: jest.fn(),
      checkReady: jest.fn(),
    };
    controller = new HealthController(
      healthService as unknown as HealthService
    );
  });

  describe('liveness', () => {
    it('should_return_service_liveness_result_when_called', () => {
      const payload = { status: 'ok' as const, timestamp: 'ts' };
      healthService.checkHealth.mockReturnValue(payload);

      expect(controller.liveness()).toBe(payload);
      expect(healthService.checkHealth).toHaveBeenCalledTimes(1);
    });
  });

  describe('readiness', () => {
    it('should_return_body_when_service_reports_ready', async () => {
      const ready: ReadinessResponseDto = {
        status: READINESS_STATUS.READY,
        database: DEPENDENCY_STATUS.CONNECTED,
        redis: DEPENDENCY_STATUS.CONNECTED,
        timestamp: 'ts',
      };
      healthService.checkReady.mockResolvedValue(ready);

      await expect(controller.readiness()).resolves.toBe(ready);
    });

    it('should_throw_503_with_diagnostic_body_when_service_reports_not_ready', async () => {
      const notReady: ReadinessResponseDto = {
        status: READINESS_STATUS.NOT_READY,
        database: DEPENDENCY_STATUS.DISCONNECTED,
        redis: DEPENDENCY_STATUS.CONNECTED,
        timestamp: 'ts',
      };
      healthService.checkReady.mockResolvedValue(notReady);

      await expect(controller.readiness()).rejects.toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
      });

      try {
        await controller.readiness();
        fail('expected readiness to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getResponse()).toBe(notReady);
      }
    });
  });
});
