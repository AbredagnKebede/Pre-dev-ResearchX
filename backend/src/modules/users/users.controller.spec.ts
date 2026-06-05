import { HttpStatus } from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { User } from '@prisma/client';

describe('UsersController', () => {
  let usersService: { deleteAccount: jest.Mock };
  let controller: UsersController;

  beforeEach(() => {
    usersService = {
      deleteAccount: jest.fn().mockResolvedValue({
        status: 'queued',
        message:
          'Account deletion queued successfully. Data will be permanently removed after 30 days.',
        hard_delete_after_days: 30,
      }),
    };
    controller = new UsersController(usersService as unknown as UsersService);
  });

  it('should_delegate_to_service_with_the_authenticated_user_id_when_called', async () => {
    await expect(
      controller.deleteAccount({ id: 'user-1' } as User)
    ).resolves.toMatchObject({ status: 'queued', hard_delete_after_days: 30 });
    expect(usersService.deleteAccount).toHaveBeenCalledWith('user-1');
  });

  it('should_respond_with_http_202_accepted_when_configured', () => {
    const httpCode = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      UsersController.prototype.deleteAccount
    );
    expect(httpCode).toBe(HttpStatus.ACCEPTED);
  });

  it('should_protect_the_endpoint_with_the_jwt_auth_guard_when_configured', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      UsersController.prototype.deleteAccount
    );
    expect(guards).toContain(JwtAuthGuard);
  });
});
