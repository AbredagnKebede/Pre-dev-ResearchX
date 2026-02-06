import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import IORedis from 'ioredis';

@Injectable()
export class RedisPubSubService implements OnModuleInit, OnModuleDestroy {
  private subscriber: IORedis;

  constructor() {
    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      this.subscriber = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
      });
    } else {
      this.subscriber = new IORedis({
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
        maxRetriesPerRequest: null,
      });
    }
  }

  async onModuleInit() {
    console.log('Redis Pub/Sub service initialized');
  }

  async onModuleDestroy() {
    await this.subscriber.quit();
  }

  /**
   * Subscribe to a Redis channel
   */
  async subscribe(channel: string, callback: (message: any) => void): Promise<void> {
    await this.subscriber.subscribe(channel);
    this.subscriber.on('message', (receivedChannel, message) => {
      if (receivedChannel === channel) {
        try {
          const parsed = JSON.parse(message);
          callback(parsed);
        } catch (error) {
          console.error('Failed to parse Redis message:', error);
        }
      }
    });
  }

  /**
   * Unsubscribe from a Redis channel
   */
  async unsubscribe(channel: string): Promise<void> {
    await this.subscriber.unsubscribe(channel);
  }

  /**
   * Get subscriber client for advanced operations
   */
  getSubscriber(): IORedis {
    return this.subscriber;
  }
}
