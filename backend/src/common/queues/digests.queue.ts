import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from './queue-names';

@Injectable()
export class DigestsQueue implements OnModuleInit, OnModuleDestroy {
  private connection: IORedis;
  public digestsQueue: Queue;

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

    this.digestsQueue = new Queue(QUEUE_NAMES.DIGESTS_WEEKLY, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential' as const,
          delay: 10000,
        },
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 50 },
      },
    });
  }

  async onModuleInit() {
    console.log('Digests queue initialized');
  }

  async onModuleDestroy() {
    await this.digestsQueue.close();
    await this.connection.quit();
  }
}
