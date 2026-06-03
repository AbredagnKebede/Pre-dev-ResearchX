import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { DigestsQueue } from '../queues/digests.queue';

@Injectable()
export class DigestSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(DigestSchedulerService.name);

  constructor(private readonly digestsQueue: DigestsQueue) {}

  async onModuleInit() {
    try {
      await this.scheduleWeeklyDigest();
      this.logger.log('Weekly digest scheduler initialized');
    } catch (error) {
      this.logger.error('Failed to initialize weekly digest scheduler:', error);
    }
  }

  private async scheduleWeeklyDigest() {
    const existingJobs =
      await this.digestsQueue.digestsQueue.getRepeatableJobs();
    const existingJob = existingJobs.find(
      job => job.id === 'weekly-digest-all-users'
    );

    if (existingJob) {
      await this.digestsQueue.digestsQueue.removeRepeatableByKey(
        existingJob.key
      );
    }

    await this.digestsQueue.digestsQueue.add(
      'weekly-digest',
      { userId: null },
      {
        jobId: 'weekly-digest-all-users',
        repeat: {
          pattern: '0 9 * * 1',
          tz: 'UTC',
        },
      }
    );

    this.logger.log('Scheduled weekly digest job (every Monday at 9 AM UTC)');
  }
}
