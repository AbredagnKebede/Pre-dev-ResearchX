import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from './queue-names';

@Injectable()
export class MonitoringQueue implements OnModuleInit, OnModuleDestroy {
  private connection: IORedis;
  public monitoringQueue: Queue;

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

    this.monitoringQueue = new Queue(QUEUE_NAMES.MONITORING_SCRAPE, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential' as const,
          delay: 5000,
        },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 500 },
      },
    });
  }

  async onModuleInit() {
    console.log('Monitoring queue initialized');
  }

  async onModuleDestroy() {
    await this.monitoringQueue.close();
    await this.connection.quit();
  }
}
