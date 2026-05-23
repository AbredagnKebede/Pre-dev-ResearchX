import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';

/**
 * Authorizes platform operators for admin-only surfaces (dead-letter replay,
 * LLM key-pool restore). Membership is an explicit allowlist of user IDs in the
 * `ADMIN_USER_IDS` env var (comma-separated) — there is no admin role on `User`,
 * and the tier-based `RolesGuard` deliberately is NOT reused here because a
 * paying customer is not a platform operator.
 *
 * Must run after `JwtAuthGuard`, which populates `request.user`. Fails closed:
 * if the allowlist is empty/unset, or the request is unauthenticated, access is
 * denied. The allowlist is parsed once at construction; changing it requires a
 * restart, which is acceptable for an operator roster.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  private readonly logger = new Logger(AdminGuard.name);
  private readonly allowlist: ReadonlySet<string>;

  constructor() {
    this.allowlist = AdminGuard.parseAllowlist(process.env.ADMIN_USER_IDS);
    if (this.allowlist.size === 0) {
      this.logger.warn(
        'ADMIN_USER_IDS is empty or unset; all admin endpoints will deny access.'
      );
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      user?: { id?: unknown };
    }>();
    const userId = request.user?.id;

    if (typeof userId !== 'string' || !this.allowlist.has(userId)) {
      throw new ForbiddenException('Admin access required.');
    }

    return true;
  }

  private static parseAllowlist(raw: string | undefined): ReadonlySet<string> {
    if (!raw) {
      return new Set();
    }
    return new Set(
      raw
        .split(',')
        .map(id => id.trim())
        .filter(id => id.length > 0)
    );
  }
}
