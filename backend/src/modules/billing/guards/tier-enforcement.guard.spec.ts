import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TierEnforcementGuard } from './tier-enforcement.guard';
import { BillingService } from '../services/billing.service';
import { REQUIRED_TIERS_KEY } from '../decorators/require-tier.decorator';
import { REQUIRED_FEATURE_KEY } from '../decorators/require-feature.decorator';

function context(
  user: Record<string, unknown> | null = { id: 'user-1' }
): ExecutionContext {
  return {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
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
      billingService as unknown as BillingService
    );
  });

  it('allows routes without tier metadata', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    await expect(guard.canActivate(context())).resolves.toBe(true);
  });

  it('allows users whose tier satisfies the required tier', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === REQUIRED_TIERS_KEY ? ['basic'] : undefined
    );
    billingService.getUserTier.mockResolvedValue({ tier: 'premium' });

    await expect(guard.canActivate(context())).resolves.toBe(true);
  });

  it('reads user id from JWT subject fallback', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === REQUIRED_TIERS_KEY ? ['free'] : undefined
    );

    await expect(guard.canActivate(context({ sub: 'user-1' }))).resolves.toBe(
      true
    );
    expect(billingService.getUserTier).toHaveBeenCalledWith('user-1');
  });

  it('throws a structured upgrade error for unavailable features', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === REQUIRED_FEATURE_KEY ? 'monitoring' : undefined
    );

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('denies missing users and insufficient required tiers', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === REQUIRED_TIERS_KEY ? ['premium', 'enterprise'] : undefined
    );

    await expect(guard.canActivate(context(null))).resolves.toBe(false);
    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('ignores unknown feature metadata', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === REQUIRED_FEATURE_KEY ? 'unknown_feature' : undefined
    );

    await expect(guard.canActivate(context())).resolves.toBe(true);
  });

  it('fails closed when the user tier is unrecognized (level defaults to 0)', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === REQUIRED_TIERS_KEY ? ['basic'] : undefined
    );
    billingService.getUserTier.mockResolvedValue({ tier: 'legacy_unknown' });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('treats an unrecognized required tier as the lowest bar when selecting the upgrade target', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === REQUIRED_TIERS_KEY ? ['mystery_tier', 'enterprise'] : undefined
    );
    billingService.getUserTier.mockResolvedValue({ tier: 'free' });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });
});
