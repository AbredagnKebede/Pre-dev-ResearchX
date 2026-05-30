import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from './queue-names';

@Injectable()
export class NotificationQueue implements OnModuleInit, OnModuleDestroy {
  private connection: IORedis;
  public emailQueue: Queue;

  constructor() {
    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      this.connection = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
      });
    } else {
      this.connection = new IORedis({
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password:
          process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
        maxRetriesPerRequest: null,
      });
    }

    this.emailQueue = new Queue(QUEUE_NAMES.NOTIFICATIONS_EMAIL, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 5,
        backoff: {
          type: 'exponential' as const,
          delay: 2000,
        },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 500 },
      },
    });
  }

  async onModuleInit() {
    console.log('Notification queue initialized');
  }

  async onModuleDestroy() {
    await this.emailQueue.close();
    await this.connection.quit();
  }
}
