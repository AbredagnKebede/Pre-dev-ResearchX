import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from './queue-names';

@Injectable()
export class DeadLetterQueue implements OnModuleDestroy {
  private readonly connection: IORedis;
  public readonly queue: Queue;

  constructor() {
    const redisUrl = process.env.REDIS_URL;
    this.connection = redisUrl
      ? new IORedis(redisUrl, { maxRetriesPerRequest: null })
      : new IORedis({
          host: process.env.REDIS_HOST || 'localhost',
          port: parseInt(process.env.REDIS_PORT || '6379', 10),
          password:
            process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
          maxRetriesPerRequest: null,
        });

    // Dead-letter entries are immutable audit records — jobs must never be
    // auto-removed on completion. removeOnFail has an age-based TTL instead
    // (set per-job in sendToDeadLetter); a missing job here means the entry
    // has aged out, which is intentional.
    this.queue = new Queue(QUEUE_NAMES.DEAD_LETTER, {
      connection: this.connection,
      defaultJobOptions: {
        removeOnComplete: false,
        attempts: 1,
      },
    });
  }

  getConnection(): IORedis {
    return this.connection;
  }

  async onModuleDestroy() {
    await this.queue.close();
    await this.connection.quit();
  }
}
