import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import IORedis from 'ioredis';

@Injectable()
export class RedisPubSubService implements OnModuleInit, OnModuleDestroy {
  private subscriber: IORedis;
  private channelCallbacks = new Map<string, Set<(message: any) => void>>();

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

    this.subscriber.on('message', (receivedChannel, message) => {
      const callbacks = this.channelCallbacks.get(receivedChannel);
      if (!callbacks || callbacks.size === 0) return;

      try {
        const parsed = JSON.parse(message);
        callbacks.forEach((callback) => callback(parsed));
      } catch (error) {
        console.error('Failed to parse Redis message:', error);
      }
    });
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
    const existingCallbacks = this.channelCallbacks.get(channel);
    if (!existingCallbacks) {
      this.channelCallbacks.set(channel, new Set([callback]));
      await this.subscriber.subscribe(channel);
      return;
    }

    existingCallbacks.add(callback);
  }

  /**
   * Unsubscribe from a Redis channel
   */
  async unsubscribe(channel: string): Promise<void> {
    this.channelCallbacks.delete(channel);
    await this.subscriber.unsubscribe(channel);
  }

  /**
   * Get subscriber client for advanced operations
   */
  getSubscriber(): IORedis {
    return this.subscriber;
  }
}
