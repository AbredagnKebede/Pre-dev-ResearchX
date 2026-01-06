import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from './queue-names';

@Injectable()
export class EmbeddingsQueue implements OnModuleInit, OnModuleDestroy {
  private connection: IORedis;
  public embeddingsQueue: Queue;

  constructor() {
    // Create Redis connection - use REDIS_URL if available, otherwise construct from host/port
    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      this.connection = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
      });
    } else {
      this.connection = new IORedis({
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
        maxRetriesPerRequest: null,
      });
    }

    // Create embeddings queue with default job options
    const defaultJobOptions = {
      attempts: 3,
      backoff: {
        type: 'exponential' as const,
        delay: 5000, // 5s, 10s, 20s
      },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 500 },
    };

    this.embeddingsQueue = new Queue(QUEUE_NAMES.EMBEDDINGS_GENERATE, {
      connection: this.connection,
      defaultJobOptions,
    });
  }

  async onModuleInit() {
    // Queue is ready to use
    console.log('Embeddings queue initialized');
  }

  async onModuleDestroy() {
    // Close queue
    await this.embeddingsQueue.close();
    await this.connection.quit();
  }
}

