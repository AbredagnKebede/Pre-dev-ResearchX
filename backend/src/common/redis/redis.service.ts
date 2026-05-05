import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import IORedis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client: IORedis;

  constructor() {
    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      this.client = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
      });
    } else {
      this.client = new IORedis({
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
        maxRetriesPerRequest: null,
      });
    }
  }

  async onModuleInit() {
    console.log('Redis service initialized');
  }

  async onModuleDestroy() {
    await this.client.quit();
  }

  /**
   * Get value from Redis
   */
  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  /**
   * Set value in Redis with optional TTL
   */
  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds) {
      await this.client.setex(key, ttlSeconds, value);
    } else {
      await this.client.set(key, value);
    }
  }

  /**
   * Increment counter and return new value
   */
  async increment(key: string, ttlSeconds?: number): Promise<number> {
    const value = await this.client.incr(key);
    if (ttlSeconds && value === 1) {
      await this.client.expire(key, ttlSeconds);
    }
    return value;
  }

  /**
   * Decrement counter and return new value
   */
  async decrement(key: string): Promise<number> {
    return this.client.decr(key);
  }

  /**
   * Delete key from Redis
   */
  async delete(key: string): Promise<void> {
    await this.client.del(key);
  }

  /**
   * Alias of `delete` — kept because the rest of the codebase consistently
   * uses `del` and matching the IORedis primitive avoids per-method translation.
   */
  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  /**
   * Returns remaining TTL in seconds (Redis semantics):
   *   -2 = key does not exist
   *   -1 = key exists but has no TTL
   *   >=0 = remaining seconds
   * Step 12 surfaces this on 429 responses as `retry_after_seconds`.
   */
  async ttl(key: string): Promise<number> {
    return this.client.ttl(key);
  }

  /**
   * Check rate limit
   * Returns true if limit is exceeded, false otherwise
   */
  async checkRateLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number,
  ): Promise<boolean> {
    const count = await this.increment(key, windowSeconds);
    return count > maxRequests;
  }

  /**
   * Get Redis client for advanced operations (Pub/Sub, etc.)
   */
  getClient(): IORedis {
    return this.client;
  }
}

