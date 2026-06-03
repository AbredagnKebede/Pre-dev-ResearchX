import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RetentionQueue } from '../../common/queues/retention.queue';
import { DeleteAccountResponseDto } from './dto/delete-account-response.dto';

const HARD_DELETE_AFTER_DAYS = 30;
const HARD_DELETE_DELAY_MS = HARD_DELETE_AFTER_DAYS * 24 * 60 * 60 * 1000;

const ANONYMIZED_FIRST_NAME = 'Deleted User';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly retentionQueue: RetentionQueue
  ) {}

  /**
   * Soft-deletes the caller's account behind a {@link HARD_DELETE_AFTER_DAYS}-day
   * grace window.
   *
   * Invariant: the database transaction is the durable source of truth. Once it
   * commits (status='deleted', `deletedAt` set, PII scrubbed, refresh tokens
   * revoked) the account is deleted even if nothing downstream runs. The delayed
   * hard-delete job is only a prompt accelerator — the daily retention-scheduler
   * backstop independently purges any account past the grace window — so a failed
   * enqueue degrades purge latency, never correctness.
   */
  async deleteAccount(userId: string): Promise<DeleteAccountResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, status: true },
    });

    if (!user) {
      // Valid JWT whose subject no longer exists (e.g. already purged): force
      // re-authentication rather than acknowledging the missing row.
      throw new UnauthorizedException('User not found');
    }

    if (user.status === 'deleted') {
      return {
        status: 'already_deleted',
        message: 'Account is already deleted.',
        hard_delete_after_days: HARD_DELETE_AFTER_DAYS,
      };
    }

    const now = new Date();
    await this.prisma.$transaction(async tx => {
      await tx.user.update({
        where: { id: userId },
        data: {
          status: 'deleted',
          deletedAt: now,
          email: `deleted_${userId}@deleted.local`,
          firstName: ANONYMIZED_FIRST_NAME,
          lastName: null,
          passwordHash: null,
        },
      });

      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    await this.scheduleHardDelete(userId);

    return {
      status: 'queued',
      message: `Account deletion queued successfully. Data will be permanently removed after ${HARD_DELETE_AFTER_DAYS} days.`,
      hard_delete_after_days: HARD_DELETE_AFTER_DAYS,
    };
  }

  /**
   * Best-effort hard-delete scheduling. The fixed `jobId` makes repeated calls
   * idempotent (BullMQ drops duplicates), and any failure is swallowed after
   * logging because the durable soft-delete plus the daily backstop already
   * guarantee the account is eventually purged.
   */
  private async scheduleHardDelete(userId: string): Promise<void> {
    try {
      await this.retentionQueue.cleanupQueue.add(
        'cleanup-user-hard-delete',
        {
          job_id: uuidv4(),
          mode: 'user',
          user_id: userId,
          hard_delete: true,
        },
        {
          jobId: `retention-hard-delete-${userId}`,
          delay: HARD_DELETE_DELAY_MS,
        }
      );
    } catch (error) {
      this.logger.error(
        `Failed to enqueue hard-delete for user ${userId}; daily backstop will reconcile`,
        error instanceof Error ? error.stack : String(error)
      );
    }
  }
}
