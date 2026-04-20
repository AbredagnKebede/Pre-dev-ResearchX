import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: {
    getAllAndOverride: jest.Mock;
  };

  const createContext = (user: unknown): ExecutionContext =>
    ({
      getClass: jest.fn(),
      getHandler: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    };
    guard = new RolesGuard(reflector as unknown as Reflector);
  });

  it('allows request when no roles are required', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    const allowed = guard.canActivate(createContext({ id: 'user-1' }));

    expect(allowed).toBe(true);
  });

  it('denies request when no authenticated user is present', () => {
    reflector.getAllAndOverride.mockReturnValue(['premium']);

    const allowed = guard.canActivate(createContext(null));

    expect(allowed).toBe(false);
  });

  it('allows users with sufficient tier', () => {
    reflector.getAllAndOverride.mockReturnValue(['premium']);

    const allowed = guard.canActivate(
      createContext({
        id: 'user-1',
        tier: 'enterprise',
      }),
    );

    expect(allowed).toBe(true);
  });

  it('denies users below required tier', () => {
    reflector.getAllAndOverride.mockReturnValue(['premium']);

    const allowed = guard.canActivate(
      createContext({
        id: 'user-1',
        tier: 'basic',
      }),
    );

    expect(allowed).toBe(false);
  });

  it('supports JWT users that only carry subscription relation data', () => {
    reflector.getAllAndOverride.mockReturnValue(['premium']);

    const allowed = guard.canActivate(
      createContext({
        id: 'user-1',
        subscriptions: [{ tier: 'premium', status: 'active' }],
      }),
    );

    expect(allowed).toBe(true);
  });
});
