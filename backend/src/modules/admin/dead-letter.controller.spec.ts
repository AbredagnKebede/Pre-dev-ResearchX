import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { HttpStatus } from '@nestjs/common';
import { DeadLetterController } from './dead-letter.controller';
import {
  DeadLetterService,
  type DeadLetterDetail,
  type ReplayResult,
} from './dead-letter.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './guards/admin.guard';

describe('DeadLetterController', () => {
  let deadLetterService: {
    list: jest.Mock;
    inspect: jest.Mock;
    replay: jest.Mock;
  };
  let controller: DeadLetterController;

  beforeEach(() => {
    deadLetterService = {
      list: jest.fn(),
      inspect: jest.fn(),
      replay: jest.fn(),
    };
    controller = new DeadLetterController(
      deadLetterService as unknown as DeadLetterService
    );
  });

  describe('list', () => {
    it('should_clamp_limit_to_100_when_called_with_a_larger_value', async () => {
      deadLetterService.list.mockResolvedValue({ entries: [], total: 0 });

      await controller.list(0, 500);

      expect(deadLetterService.list).toHaveBeenCalledWith(0, 100);
    });

    it('should_forward_offset_and_limit_unchanged_when_within_bounds', async () => {
      deadLetterService.list.mockResolvedValue({ entries: [], total: 0 });

      await controller.list(10, 25);

      expect(deadLetterService.list).toHaveBeenCalledWith(10, 25);
    });
  });

  describe('inspect', () => {
    it('should_delegate_to_service_when_called', async () => {
      const detail = { jobId: 'dlq-1' } as DeadLetterDetail;
      deadLetterService.inspect.mockResolvedValue(detail);

      await expect(controller.inspect('dlq-1')).resolves.toBe(detail);
      expect(deadLetterService.inspect).toHaveBeenCalledWith('dlq-1');
    });
  });

  describe('replay', () => {
    it('should_delegate_to_service_when_called', async () => {
      const result = { status: 'replayed' } as ReplayResult;
      deadLetterService.replay.mockResolvedValue(result);

      await expect(controller.replay('dlq-1')).resolves.toBe(result);
      expect(deadLetterService.replay).toHaveBeenCalledWith('dlq-1');
    });

    it('should_respond_with_http_200_when_configured', () => {
      const httpCode = Reflect.getMetadata(
        HTTP_CODE_METADATA,
        DeadLetterController.prototype.replay
      );
      expect(httpCode).toBe(HttpStatus.OK);
    });
  });

  it('should_guard_the_controller_with_jwt_then_admin_guard', () => {
    const guards: unknown[] = Reflect.getMetadata(
      GUARDS_METADATA,
      DeadLetterController
    );
    expect(guards).toEqual([JwtAuthGuard, AdminGuard]);
  });
});
