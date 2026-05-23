import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { AdminGuard } from './admin.guard';

function contextFor(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('AdminGuard', () => {
  const ORIGINAL = process.env.ADMIN_USER_IDS;

  afterEach(() => {
    process.env.ADMIN_USER_IDS = ORIGINAL;
    jest.restoreAllMocks();
  });

  it('should_allow_when_user_id_is_in_the_allowlist', () => {
    process.env.ADMIN_USER_IDS = 'admin-1, admin-2';
    const guard = new AdminGuard();

    expect(guard.canActivate(contextFor({ id: 'admin-2' }))).toBe(true);
  });

  it('should_deny_when_user_id_is_not_in_the_allowlist', () => {
    process.env.ADMIN_USER_IDS = 'admin-1';
    const guard = new AdminGuard();

    expect(() => guard.canActivate(contextFor({ id: 'someone-else' }))).toThrow(
      ForbiddenException
    );
  });

  it('should_deny_when_request_is_unauthenticated', () => {
    process.env.ADMIN_USER_IDS = 'admin-1';
    const guard = new AdminGuard();

    expect(() => guard.canActivate(contextFor(undefined))).toThrow(
      ForbiddenException
    );
  });

  it('should_fail_closed_and_warn_when_allowlist_is_unset', () => {
    delete process.env.ADMIN_USER_IDS;
    const guard = new AdminGuard();

    expect(() => guard.canActivate(contextFor({ id: 'admin-1' }))).toThrow(
      ForbiddenException
    );
  });

  it('should_fail_closed_when_allowlist_is_only_whitespace_and_commas', () => {
    process.env.ADMIN_USER_IDS = ' , , ';
    const guard = new AdminGuard();

    expect(() => guard.canActivate(contextFor({ id: 'admin-1' }))).toThrow(
      ForbiddenException
    );
  });

  it('should_deny_when_user_id_is_not_a_string', () => {
    process.env.ADMIN_USER_IDS = 'admin-1';
    const guard = new AdminGuard();

    expect(() => guard.canActivate(contextFor({ id: 123 }))).toThrow(
      ForbiddenException
    );
  });
});
