import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BillingService } from '../services/billing.service';
import { REQUIRED_TIERS_KEY } from '../decorators/require-tier.decorator';
import { REQUIRED_FEATURE_KEY } from '../decorators/require-feature.decorator';
import { TIER_HIERARCHY } from '../constants/tier-limits';

// Features mapped to minimum tier required
const FEATURE_TIER_MAP: Record<string, string> = {
  collaboration: 'premium',
  monitoring: 'premium',
  unlimited_research: 'premium',
  custom_retention: 'enterprise',
  api_access: 'enterprise',
};

@Injectable()
export class TierEnforcementGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly billingService: BillingService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredTiers = this.reflector.getAllAndOverride<string[]>(
      REQUIRED_TIERS_KEY,
      [context.getHandler(), context.getClass()]
    );

    const requiredFeature = this.reflector.getAllAndOverride<string>(
      REQUIRED_FEATURE_KEY,
      [context.getHandler(), context.getClass()]
    );

    // No tier or feature requirements → allow
    if (!requiredTiers && !requiredFeature) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const userId = request.user?.id || request.user?.sub;

    if (!userId) {
      return false;
    }

    const { tier: userTier } = await this.billingService.getUserTier(userId);
    const userLevel = TIER_HIERARCHY[userTier] ?? 0;

    // Check tier requirement
    if (requiredTiers) {
      // Unknown required-tier names fail CLOSED (Infinity): a typo in a
      // @RequireTier decorator must never silently grant access to everyone.
      const hasAccess = requiredTiers.some(
        required =>
          userLevel >= (TIER_HIERARCHY[required] ?? Number.POSITIVE_INFINITY)
      );

      if (!hasAccess) {
        const lowestRequired = requiredTiers.reduce((min, t) =>
          (TIER_HIERARCHY[t] ?? 99) < (TIER_HIERARCHY[min] ?? 99) ? t : min
        );

        throw new ForbiddenException({
          statusCode: 403,
          message: 'This feature requires a higher subscription tier',
          error: 'Tier Limit Exceeded',
          current_tier: userTier,
          required_tier: lowestRequired,
          upgrade_url: '/billing',
        });
      }
    }

    // Check feature requirement
    if (requiredFeature) {
      const minTierForFeature = FEATURE_TIER_MAP[requiredFeature];

      if (minTierForFeature) {
        const requiredLevel = TIER_HIERARCHY[minTierForFeature] ?? 0;

        if (userLevel < requiredLevel) {
          throw new ForbiddenException({
            statusCode: 403,
            message: `The "${requiredFeature}" feature requires a ${minTierForFeature} or higher subscription`,
            error: 'Feature Not Available',
            current_tier: userTier,
            required_tier: minTierForFeature,
            upgrade_url: '/billing',
          });
        }
      }
    }

    return true;
  }
}
