import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from './queue-names';

@Injectable()
export class RetentionQueue implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionQueue.name);
  private connection: IORedis;
  public cleanupQueue: Queue;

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

    this.cleanupQueue = new Queue(QUEUE_NAMES.RETENTION_CLEANUP, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 500 },
      },
    });
  }

  async onModuleInit() {
    this.logger.log('Retention queue initialized');
  }

  async onModuleDestroy() {
    await this.cleanupQueue.close();
    await this.connection.quit();
  }
}
