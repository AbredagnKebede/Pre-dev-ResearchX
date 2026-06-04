import { Logger } from '@nestjs/common';
import { HealthService } from './health.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import {
  DEPENDENCY_STATUS,
  LIVENESS_STATUS,
  READINESS_PROBE_TIMEOUT_MS,
  READINESS_STATUS,
} from './health.constants';

describe('HealthService', () => {
  let service: HealthService;
  let prisma: { $queryRaw: jest.Mock };
  let ping: jest.Mock;
  let redis: { getClient: jest.Mock };

  beforeEach(() => {
    prisma = { $queryRaw: jest.fn() };
    ping = jest.fn();
    redis = { getClient: jest.fn().mockReturnValue({ ping }) };
    service = new HealthService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService
    );
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('checkHealth', () => {
    it('should_return_ok_status_and_iso_timestamp_when_liveness_checked', () => {
      const result = service.checkHealth();

      expect(result.status).toBe(LIVENESS_STATUS);
      expect(() => new Date(result.timestamp).toISOString()).not.toThrow();
      expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    });

    it('should_not_touch_any_dependency_when_liveness_checked', () => {
      service.checkHealth();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(redis.getClient).not.toHaveBeenCalled();
    });
  });

  describe('checkReady', () => {
    it('should_report_ready_when_all_dependencies_are_reachable', async () => {
      prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
      ping.mockResolvedValue('PONG');

      const result = await service.checkReady();

      expect(result).toMatchObject({
        status: READINESS_STATUS.READY,
        database: DEPENDENCY_STATUS.CONNECTED,
        redis: DEPENDENCY_STATUS.CONNECTED,
      });
      expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    });

    it('should_report_not_ready_and_log_when_database_probe_fails', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      prisma.$queryRaw.mockRejectedValue(new Error('db down'));
      ping.mockResolvedValue('PONG');

      const result = await service.checkReady();

      expect(result.status).toBe(READINESS_STATUS.NOT_READY);
      expect(result.database).toBe(DEPENDENCY_STATUS.DISCONNECTED);
      expect(result.redis).toBe(DEPENDENCY_STATUS.CONNECTED);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('postgres'),
        expect.any(String)
      );
    });

    it('should_report_not_ready_when_redis_probe_fails', async () => {
      prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
      ping.mockRejectedValue(new Error('redis down'));

      const result = await service.checkReady();

      expect(result.status).toBe(READINESS_STATUS.NOT_READY);
      expect(result.database).toBe(DEPENDENCY_STATUS.CONNECTED);
      expect(result.redis).toBe(DEPENDENCY_STATUS.DISCONNECTED);
    });

    it('should_report_not_ready_when_every_dependency_fails', async () => {
      prisma.$queryRaw.mockRejectedValue(new Error('db down'));
      ping.mockRejectedValue(new Error('redis down'));

      const result = await service.checkReady();

      expect(result.status).toBe(READINESS_STATUS.NOT_READY);
      expect(result.database).toBe(DEPENDENCY_STATUS.DISCONNECTED);
      expect(result.redis).toBe(DEPENDENCY_STATUS.DISCONNECTED);
    });

    it('should_log_string_when_a_probe_rejects_with_non_error', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
      ping.mockRejectedValue('boom');

      const result = await service.checkReady();

      expect(result.redis).toBe(DEPENDENCY_STATUS.DISCONNECTED);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('redis'),
        'boom'
      );
    });

    it('should_mark_dependency_disconnected_when_probe_exceeds_timeout', async () => {
      jest.useFakeTimers();
      prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
      ping.mockReturnValue(new Promise(() => undefined));

      const pending = service.checkReady();
      await jest.advanceTimersByTimeAsync(READINESS_PROBE_TIMEOUT_MS + 1);
      const result = await pending;

      expect(result.status).toBe(READINESS_STATUS.NOT_READY);
      expect(result.redis).toBe(DEPENDENCY_STATUS.DISCONNECTED);
    });
  });
});
