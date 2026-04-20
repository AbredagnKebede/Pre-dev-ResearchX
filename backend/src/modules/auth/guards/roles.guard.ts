import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';

const tierHierarchy: Record<string, number> = {
  enterprise: 4,
  premium: 3,
  basic: 2,
  free: 1,
};

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      return false;
    }

    // Resolve tier from either JWT payload or hydrated user with subscription relation.
    const userTier = this.resolveUserTier(user);
    const userLevel = tierHierarchy[userTier] || 0;

    // User can access if their tier level is >= any required role level
    // Role hierarchy: Enterprise > Premium > Basic > Free
    return requiredRoles.some((role) => {
      const roleLevel = tierHierarchy[role] || 0;
      return userLevel >= roleLevel;
    });
  }

  private resolveUserTier(user: unknown): string {
    if (!user || typeof user !== 'object') {
      return 'free';
    }

    const directTier = (user as { tier?: unknown }).tier;
    if (typeof directTier === 'string') {
      return directTier;
    }

    const subscriptionTier = (
      user as { subscriptions?: Array<{ tier?: unknown }> }
    ).subscriptions?.[0]?.tier;
    if (typeof subscriptionTier === 'string') {
      return subscriptionTier;
    }

    return 'free';
  }
}

