import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RetentionQueue } from '../../common/queues/retention.queue';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly retentionQueue: RetentionQueue,
  ) {}

  /**
   * Delete user account (soft-delete)
   */
  async deleteAccount(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (user.status === 'deleted') {
      return { message: 'Account is already deleted' };
    }

    // Soft-delete: anonymize PII and set status to deleted
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          status: 'deleted',
          email: `deleted_${userId}@deleted.local`,
          firstName: 'Deleted User',
          lastName: null,
          passwordHash: null,
          // deletedAt will be set automatically via database default or migration
        },
      });

      // Revoke all refresh tokens
      await tx.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
    });

    // Enqueue retention cleanup job
    await this.retentionQueue.cleanupQueue.add(
      'cleanup-user',
      {
        job_id: uuidv4(),
        mode: 'user',
        user_id: userId,
        hard_delete: false,
      },
      {
        jobId: `retention-cleanup-${userId}`,
      },
    );

    return { message: 'Account deleted successfully. Data will be permanently removed after 30 days.' };
  }
}

