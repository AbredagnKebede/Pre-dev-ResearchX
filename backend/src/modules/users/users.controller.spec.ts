import { HttpStatus } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  it('is configured as HTTP 202 and returns the async deletion response body', async () => {
    const usersService = {
      deleteAccount: jest.fn().mockResolvedValue({
        status: 'queued',
        message: 'Account deletion queued successfully. Data will be permanently removed after 30 days.',
        hard_delete_after_days: 30,
      }),
    };
    const controller = new UsersController(usersService as unknown as UsersService);

    const httpCodeMetadata = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      UsersController.prototype.deleteAccount,
    );

    await expect(controller.deleteAccount({ id: 'user-1' } as any)).resolves.toMatchObject({
      status: 'queued',
      hard_delete_after_days: 30,
    });
    expect(httpCodeMetadata).toBe(HttpStatus.ACCEPTED);
    expect(usersService.deleteAccount).toHaveBeenCalledWith('user-1');
  });
});
