import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TierEnforcementGuard } from './tier-enforcement.guard';
import { REQUIRED_TIERS_KEY } from '../decorators/require-tier.decorator';
import { REQUIRED_FEATURE_KEY } from '../decorators/require-feature.decorator';

function context(user = { id: 'user-1' }) {
  return {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as any;
}

describe('TierEnforcementGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let billingService: { getUserTier: jest.Mock };
  let guard: TierEnforcementGuard;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    billingService = {
      getUserTier: jest.fn().mockResolvedValue({ tier: 'free' }),
    };
    guard = new TierEnforcementGuard(
      reflector as unknown as Reflector,
      billingService as any,
    );
  });

  it('allows routes without tier metadata', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    await expect(guard.canActivate(context())).resolves.toBe(true);
  });

  it('allows users whose tier satisfies the required tier', async () => {
    reflector.getAllAndOverride.mockImplementation((key) =>
      key === REQUIRED_TIERS_KEY ? ['basic'] : undefined,
    );
    billingService.getUserTier.mockResolvedValue({ tier: 'premium' });

    await expect(guard.canActivate(context())).resolves.toBe(true);
  });

  it('reads user id from JWT subject fallback', async () => {
    reflector.getAllAndOverride.mockImplementation((key) =>
      key === REQUIRED_TIERS_KEY ? ['free'] : undefined,
    );

    await expect(guard.canActivate(context({ sub: 'user-1' } as any))).resolves.toBe(
      true,
    );
    expect(billingService.getUserTier).toHaveBeenCalledWith('user-1');
  });

  it('throws a structured upgrade error for unavailable features', async () => {
    reflector.getAllAndOverride.mockImplementation((key) =>
      key === REQUIRED_FEATURE_KEY ? 'monitoring' : undefined,
    );

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('denies missing users and insufficient required tiers', async () => {
    reflector.getAllAndOverride.mockImplementation((key) =>
      key === REQUIRED_TIERS_KEY ? ['premium', 'enterprise'] : undefined,
    );

    await expect(guard.canActivate(context(null as any))).resolves.toBe(false);
    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('ignores unknown feature metadata', async () => {
    reflector.getAllAndOverride.mockImplementation((key) =>
      key === REQUIRED_FEATURE_KEY ? 'unknown_feature' : undefined,
    );

    await expect(guard.canActivate(context())).resolves.toBe(true);
  });
});
