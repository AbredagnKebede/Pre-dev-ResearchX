import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../../../common/redis/redis.service';

/**
 * Rate Limiter Service for LLM API Requests
 * 
 * Implements token bucket algorithm with Redis for distributed rate limiting.
 * Ensures we never exceed Gemini API rate limits by throttling requests before sending.
 * 
 * Strategy:
 * - Tracks requests per minute (RPM) using Redis counters
 * - Uses sliding window with 60-second TTL
 * - Waits and retries if limit approached
 * - Configurable safety margin to stay well under limits
 */
@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name);
  
  // Default Gemini rate limits (conservative for free tier)
  private readonly defaultRpmLimit: number;
  private readonly safetyMargin: number;
  private readonly windowSeconds = 60;
  private readonly maxWaitTimeMs = 60000; // Max 60 seconds wait
  private readonly checkIntervalMs = 500; // Check every 500ms when waiting
  
  // Cooldown tracking for when we get 429 errors
  private readonly cooldownKeyPrefix = 'llm:cooldown:';
  private readonly defaultCooldownSeconds = 120; // 2 minutes cooldown after 429

  constructor(
    private readonly redisService: RedisService,
    private readonly configService: ConfigService,
  ) {
    // Get tier from config or determine from RPM limit
    const tier = this.configService.get<string>('GEMINI_TIER') || this.detectTierFromConfig();
    
    // Tier-based rate limits (based on Gemini API documentation)
    // Using 80% safety margin for each tier
    const tierLimits: Record<string, { rpm: number; safety: number }> = {
      free: { rpm: 5, safety: 4 },        // Free tier: 5 RPM, use 4 RPM (80%)
      tier1: { rpm: 300, safety: 240 },  // Tier 1 (Paid): 300 RPM, use 240 RPM (80%)
      tier2: { rpm: 1000, safety: 800 },  // Tier 2: 1000 RPM, use 800 RPM (80%)
    };

    const limits: { rpm: number; safety: number } = tierLimits[tier] ?? tierLimits.free!;
    
    // Allow manual override via GEMINI_RPM_LIMIT env var
    const manualRpmLimit = this.configService.get<string>('GEMINI_RPM_LIMIT');
    if (manualRpmLimit) {
      const manualLimit = parseInt(manualRpmLimit, 10);
      if (manualLimit > 0) {
        this.defaultRpmLimit = manualLimit;
        this.safetyMargin = Math.floor(manualLimit * 0.8);
        this.logger.warn(
          `Using manual RPM limit override: ${this.safetyMargin} RPM (from ${this.defaultRpmLimit} RPM limit)`,
        );
      } else {
        this.defaultRpmLimit = limits.rpm;
        this.safetyMargin = limits.safety;
      }
    } else {
      this.defaultRpmLimit = limits.rpm;
      this.safetyMargin = limits.safety;
    }
    
    // Log to both NestJS logger and console for visibility
    const logMessage = `Rate limiter initialized for ${tier} tier: ${this.safetyMargin} RPM (safety margin from ${this.defaultRpmLimit} RPM limit)`;
    this.logger.log(logMessage);
    console.log(`[RateLimiterService] ${logMessage}`);
  }

  /**
   * Detect tier from RPM limit if GEMINI_TIER is not set
   * Helps with backward compatibility
   */
  private detectTierFromConfig(): string {
    const manualRpm = this.configService.get<string>('GEMINI_RPM_LIMIT');
    if (manualRpm) {
      const rpm = parseInt(manualRpm, 10);
      if (rpm >= 800) return 'tier2';
      if (rpm >= 240) return 'tier1';
    }
    return 'free';
  }

  /**
   * Acquire permission to make a request
   * Waits if necessary to ensure we don't exceed rate limits
   * Uses atomic increment-and-check to prevent race conditions
   * Also checks for cooldown periods after 429 errors
   * 
   * @param provider Provider name (e.g., 'google')
   * @returns Promise that resolves when request can be made
   */
  async acquire(provider: string): Promise<void> {
    // First check if we're in cooldown period
    const cooldownKey = `${this.cooldownKeyPrefix}${provider}`;
    const cooldownUntil = await this.redisService.get(cooldownKey);
    
    if (cooldownUntil) {
      const cooldownTime = parseInt(cooldownUntil, 10);
      const now = Math.floor(Date.now() / 1000);
      const remainingCooldown = cooldownTime - now;
      
      if (remainingCooldown > 0) {
        const waitMs = remainingCooldown * 1000;
        this.logger.warn(
          `Provider ${provider} is in cooldown period. Waiting ${remainingCooldown}s before retry...`,
        );
        await this.delay(Math.min(waitMs, this.maxWaitTimeMs));
        // Retry after cooldown
        return this.acquire(provider);
      }
    }

    const key = this.getRateLimitKey(provider);
    const startTime = Date.now();

    while (Date.now() - startTime < this.maxWaitTimeMs) {
      // Atomically increment and check - prevents race conditions
      const newCount = await this.redisService.increment(key, this.windowSeconds);
      
      this.logger.debug(
        `Rate limit check: ${newCount}/${this.safetyMargin} (key: ${key})`,
      );
      
      if (newCount <= this.safetyMargin) {
        // We're under the limit, proceed
        if (newCount > this.safetyMargin * 0.8) {
          this.logger.warn(
            `Rate limit approaching: ${newCount}/${this.safetyMargin} requests in current window`,
          );
        }
        return;
      }

      // We're over the limit, decrement back and wait
      await this.decrement(key);
      const waitTime = this.calculateWaitTime(newCount);
      
      this.logger.warn(
        `Rate limit exceeded (${newCount}/${this.safetyMargin}). Waiting ${waitTime}ms before retry...`,
      );
      
      await this.delay(Math.min(waitTime, this.checkIntervalMs));
    }

    // If we've waited too long, throw error
    throw new Error(
      `Rate limit acquisition timeout: Could not acquire permission within ${this.maxWaitTimeMs}ms`,
    );
  }

  /**
   * Record a 429 rate limit error and set cooldown period
   * This should be called when we get a 429 error from the API
   */
  async recordRateLimitError(provider: string, retryAfterSeconds?: number): Promise<void> {
    const cooldownKey = `${this.cooldownKeyPrefix}${provider}`;
    const cooldownSeconds = retryAfterSeconds || this.defaultCooldownSeconds;
    const cooldownUntil = Math.floor(Date.now() / 1000) + cooldownSeconds;
    
    await this.redisService.set(
      cooldownKey,
      cooldownUntil.toString(),
      cooldownSeconds,
    );
    
    this.logger.warn(
      `Rate limit error recorded for ${provider}. Cooldown until ${new Date(cooldownUntil * 1000).toISOString()} (${cooldownSeconds}s)`,
    );
  }

  /**
   * Decrement counter (used when we increment but are over limit)
   */
  private async decrement(key: string): Promise<void> {
    await this.redisService.decrement(key);
  }

  /**
   * Get current request count for a provider
   */
  async getCurrentCount(provider: string): Promise<number> {
    const key = this.getRateLimitKey(provider);
    const count = await this.redisService.get(key);
    return count ? parseInt(count, 10) : 0;
  }

  /**
   * Get remaining requests available in current window
   */
  async getRemainingRequests(provider: string): Promise<number> {
    const current = await this.getCurrentCount(provider);
    return Math.max(0, this.safetyMargin - current);
  }

  /**
   * Calculate wait time based on current count
   * Uses exponential backoff with jitter
   */
  private calculateWaitTime(currentCount: number): number {
    const overLimit = currentCount - this.safetyMargin;
    const baseWait = Math.min(1000 * Math.pow(2, overLimit), 10000); // Max 10s
    const jitter = Math.random() * 500; // Add 0-500ms jitter
    return Math.min(baseWait + jitter, this.maxWaitTimeMs);
  }

  /**
   * Get Redis key for rate limit counter
   */
  private getRateLimitKey(provider: string): string {
    const now = Math.floor(Date.now() / 1000);
    const window = Math.floor(now / this.windowSeconds);
    return `llm:rate_limit:${provider}:${window}`;
  }

  /**
   * Delay helper
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

