import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RetentionQueue } from '../../common/queues/retention.queue';
import { v4 as uuidv4 } from 'uuid';
import { DeleteAccountResponseDto } from './dto/delete-account-response.dto';

const HARD_DELETE_AFTER_DAYS = 30;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly retentionQueue: RetentionQueue,
  ) {}

  /**
   * Delete user account (soft-delete)
   */
  async deleteAccount(userId: string): Promise<DeleteAccountResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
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
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          status: 'deleted',
          deletedAt: now,
          email: `deleted_${userId}@deleted.local`,
          firstName: 'Deleted User',
          lastName: null,
          passwordHash: null,
        },
      });

      await tx.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });
    });

    await this.retentionQueue.cleanupQueue.add(
      'cleanup-user',
      {
        job_id: uuidv4(),
        mode: 'user',
        user_id: userId,
        hard_delete: false,
      },
      {
        jobId: `retention-soft-delete-${userId}`,
      },
    );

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
        delay: HARD_DELETE_AFTER_DAYS * 24 * 60 * 60 * 1000,
      },
    );

    return {
      status: 'queued',
      message: 'Account deletion queued successfully. Data will be permanently removed after 30 days.',
      hard_delete_after_days: HARD_DELETE_AFTER_DAYS,
    };
  }
}

