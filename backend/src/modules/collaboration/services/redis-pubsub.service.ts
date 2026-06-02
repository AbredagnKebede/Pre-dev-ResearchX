import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import IORedis from 'ioredis';
import { RealtimeMessage } from '../websocket-event.schemas';

type PubSubCallback = (message: RealtimeMessage) => void;

@Injectable()
export class RedisPubSubService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisPubSubService.name);
  private subscriber: IORedis;
  private channelCallbacks = new Map<string, Set<PubSubCallback>>();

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
        password:
          process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
        maxRetriesPerRequest: null,
      });
    }

    this.subscriber.on('message', (receivedChannel, message) => {
      const callbacks = this.channelCallbacks.get(receivedChannel);
      if (!callbacks || callbacks.size === 0) return;

      try {
        const parsed = JSON.parse(message) as RealtimeMessage;
        callbacks.forEach(callback => callback(parsed));
      } catch (error) {
        this.logger.error(
          `Failed to parse Redis pub/sub message on ${receivedChannel}`,
          error instanceof Error ? error.stack : String(error)
        );
      }
    });
  }

  async onModuleInit() {
    this.logger.log('Redis Pub/Sub service initialized');
  }

  async onModuleDestroy() {
    await this.subscriber.quit();
  }

  /**
   * Subscribe to a Redis channel
   */
  async subscribe(channel: string, callback: PubSubCallback): Promise<void> {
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
