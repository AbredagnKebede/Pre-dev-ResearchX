import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { S3Service } from '../../common/s3/s3.service';
import {
  DEFAULT_FILES_PENDING_UPLOAD_TTL_SECONDS,
  DEFAULT_FILES_STALE_CLEANUP_INTERVAL_SECONDS,
  readPositiveIntegerEnv,
} from './files.config';

const CLEANUP_BATCH_SIZE = 100;
const LOCK_KEY = 'files:stale-pending-cleanup:lock';

@Injectable()
export class FilesCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FilesCleanupService.name);
  private readonly pendingUploadTtlSeconds = readPositiveIntegerEnv(
    'FILES_PENDING_UPLOAD_TTL_SECONDS',
    DEFAULT_FILES_PENDING_UPLOAD_TTL_SECONDS
  );
  private readonly cleanupIntervalSeconds = readPositiveIntegerEnv(
    'FILES_STALE_CLEANUP_INTERVAL_SECONDS',
    DEFAULT_FILES_STALE_CLEANUP_INTERVAL_SECONDS
  );
  private interval: ReturnType<typeof setInterval> | null = null;

  /* istanbul ignore next -- Nest DI constructor parameter metadata has no runtime branch behavior. */
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly redisService: RedisService
  ) {}

  async onModuleInit(): Promise<void> {
    await this.runWithLock(() => this.cleanupStalePendingUploads());
    this.interval = setInterval(
      () => void this.runWithLock(() => this.cleanupStalePendingUploads()),
      this.cleanupIntervalSeconds * 1000
    );
  }

  onModuleDestroy(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  async cleanupStalePendingUploads(): Promise<{
    scanned: number;
    markedFailed: number;
    s3Deleted: number;
  }> {
    const expiresBefore = new Date(
      Date.now() - this.pendingUploadTtlSeconds * 1000
    );
    const staleAttachments = await this.prisma.attachment.findMany({
      where: {
        status: 'pending',
        createdAt: { lte: expiresBefore },
      },
      select: {
        id: true,
        s3Key: true,
        uploadedBy: true,
        researchProjectId: true,
      },
      take: CLEANUP_BATCH_SIZE,
      orderBy: { createdAt: 'asc' },
    });

    let markedFailed = 0;
    let s3Deleted = 0;

    for (const attachment of staleAttachments) {
      const transition = await this.prisma.attachment.updateMany({
        where: {
          id: attachment.id,
          status: 'pending',
        },
        data: {
          status: 'failed',
        },
      });

      if (transition.count === 0) {
        continue;
      }

      markedFailed += 1;
      try {
        await this.s3Service.deleteFile(attachment.s3Key);
        s3Deleted += 1;
      } catch (error) {
        this.logger.error(
          `Failed to delete stale pending upload object attachment_id=${attachment.id} research_project_id=${attachment.researchProjectId} uploaded_by=${attachment.uploadedBy ?? 'null'}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    if (staleAttachments.length > 0) {
      this.logger.log(
        `Files stale pending cleanup scanned=${staleAttachments.length} marked_failed=${markedFailed} s3_deleted=${s3Deleted}`
      );
    }

    return { scanned: staleAttachments.length, markedFailed, s3Deleted };
  }

  private async runWithLock(
    work: () => Promise<void | unknown>
  ): Promise<void> {
    const token = uuidv4();
    let client: ReturnType<RedisService['getClient']>;
    let acquired: string | null;

    try {
      client = this.redisService.getClient();
      acquired = await client.set(
        LOCK_KEY,
        token,
        'EX',
        this.cleanupIntervalSeconds,
        'NX'
      );
    } catch (error) {
      this.logger.error(
        `Files stale pending cleanup lock unavailable: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return;
    }

    if (acquired !== 'OK') {
      return;
    }

    try {
      await work();
    } catch (error) {
      this.logger.error(
        `Files stale pending cleanup failed: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      await client
        .eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
          1,
          LOCK_KEY,
          token
        )
        .catch((error: unknown) => {
          this.logger.error(
            `Files stale pending cleanup lock release failed: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        });
    }
  }
}
