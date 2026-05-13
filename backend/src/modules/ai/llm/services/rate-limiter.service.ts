import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../../../common/redis/redis.service';
import type { LLMAdapterMetrics } from './llm-observability.metrics';
import { LLMRateLimiterTimeoutError } from '../errors/llm.errors';

/**
 * Rate Limiter Service for LLM API Requests
 * 
 * Implements token bucket algorithm with Redis for distributed rate limiting.
 * Supports per-provider rate limits to ensure we never exceed API rate limits.
 * 
 * Strategy:
 * - Tracks requests per minute (RPM) using Redis counters per provider
 * - Uses sliding window with 60-second TTL
 * - Waits and retries if limit approached
 * - Configurable safety margin (80%) to stay well under limits
 * - Per-provider configuration with environment variable overrides
 */
@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name);
  
  private readonly providerLimits: Map<string, { rpm: number; safety: number }>;
  private readonly providerConcurrencyLimits: Map<string, number>;
  private readonly fallbackConcurrencyLimits: Map<string, number>;
  private readonly windowSeconds = 60;
  private readonly maxWaitTimeMs = 60000; // Max 60 seconds wait
  private readonly checkIntervalMs = 500; // Check every 500ms when waiting
  private readonly concurrencyLeaseTtlSeconds = 300;
  
  // Cooldown tracking for when we get 429 errors
  private readonly cooldownKeyPrefix = 'llm:cooldown:';
  private readonly defaultCooldownSeconds = 120; // 2 minutes cooldown after 429
  private metrics: LLMAdapterMetrics | undefined;

  constructor(
    private readonly redisService: RedisService,
    private readonly configService: ConfigService,
  ) {
    this.providerLimits = new Map();
    this.providerConcurrencyLimits = new Map();
    this.fallbackConcurrencyLimits = new Map();
    this.initializeProviderLimits();
    this.initializeConcurrencyLimits();
    this.logProviderLimits();
  }

  setMetrics(metrics: LLMAdapterMetrics | undefined): void {
    this.metrics = metrics;
  }

  /**
   * Initialize rate limits for all providers
   * Supports environment variable overrides per provider
   */
  private initializeProviderLimits(): void {
    // Google (Gemini) - maintain backward compatibility
    const geminiTier = this.configService.get<string>('GEMINI_TIER') || this.detectGeminiTier();
    const geminiLimits = this.getGeminiLimits(geminiTier);
    const geminiManualRpm = this.configService.get<string>('GEMINI_RPM_LIMIT');
    if (geminiManualRpm) {
      const manualLimit = parseInt(geminiManualRpm, 10);
      if (manualLimit > 0) {
        this.providerLimits.set('google', {
          rpm: manualLimit,
          safety: this.calculateSafetyMargin(manualLimit),
        });
      } else {
        this.providerLimits.set('google', geminiLimits);
      }
    } else {
      this.providerLimits.set('google', geminiLimits);
    }

    // Groq - Free tier: 30 RPM, use 24 RPM (80% safety margin)
    const groqManualRpm = this.configService.get<string>('GROQ_RPM_LIMIT');
    if (groqManualRpm) {
      const manualLimit = parseInt(groqManualRpm, 10);
      if (manualLimit > 0) {
        this.providerLimits.set('groq', {
          rpm: manualLimit,
          safety: this.calculateSafetyMargin(manualLimit),
        });
      } else {
        this.providerLimits.set('groq', { rpm: 30, safety: 24 });
      }
    } else {
      this.providerLimits.set('groq', { rpm: 30, safety: 24 });
    }

    // OpenRouter - Free tier: 20 RPM, use 16 RPM (80% safety margin)
    // Note: Also has daily limit of 50 requests (handled separately if needed)
    const openrouterManualRpm = this.configService.get<string>('OPENROUTER_RPM_LIMIT');
    if (openrouterManualRpm) {
      const manualLimit = parseInt(openrouterManualRpm, 10);
      if (manualLimit > 0) {
        this.providerLimits.set('openrouter', {
          rpm: manualLimit,
          safety: this.calculateSafetyMargin(manualLimit),
        });
      } else {
        this.providerLimits.set('openrouter', { rpm: 20, safety: 16 });
      }
    } else {
      this.providerLimits.set('openrouter', { rpm: 20, safety: 16 });
    }
  }

  private calculateSafetyMargin(rpmLimit: number): number {
    return Math.max(1, Math.floor(rpmLimit * 0.8));
  }

  private initializeConcurrencyLimits(): void {
    const getLimit = (envName: string, fallback: number): number => {
      const raw = this.configService.get<string>(envName);
      const parsed = raw ? parseInt(raw, 10) : Number.NaN;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    };

    this.providerConcurrencyLimits.set(
      'google',
      getLimit('LLM_PROVIDER_CONCURRENCY_GOOGLE', 4),
    );
    this.providerConcurrencyLimits.set(
      'groq',
      getLimit('LLM_PROVIDER_CONCURRENCY_GROQ', 2),
    );
    this.providerConcurrencyLimits.set(
      'openrouter',
      getLimit('LLM_PROVIDER_CONCURRENCY_OPENROUTER', 2),
    );

    this.fallbackConcurrencyLimits.set(
      'groq',
      getLimit('LLM_FALLBACK_CONCURRENCY_GROQ', 1),
    );
    this.fallbackConcurrencyLimits.set(
      'openrouter',
      getLimit('LLM_FALLBACK_CONCURRENCY_OPENROUTER', 1),
    );
  }

  /**
   * Get Gemini limits based on tier
   */
  private getGeminiLimits(tier: string): { rpm: number; safety: number } {
    const tierLimits: Record<string, { rpm: number; safety: number }> = {
      free: { rpm: 5, safety: 4 },
      tier1: { rpm: 300, safety: 240 },
      tier2: { rpm: 1000, safety: 800 },
    };
    return tierLimits[tier] ?? tierLimits.free!;
  }

  /**
   * Detect Gemini tier from RPM limit if GEMINI_TIER is not set
   */
  private detectGeminiTier(): string {
    const manualRpm = this.configService.get<string>('GEMINI_RPM_LIMIT');
    if (manualRpm) {
      const rpm = parseInt(manualRpm, 10);
      if (rpm >= 800) return 'tier2';
      if (rpm >= 240) return 'tier1';
    }
    return 'free';
  }

  /**
   * Log initialized provider limits
   */
  private logProviderLimits(): void {
    const limits: string[] = [];
    this.providerLimits.forEach((limit, provider) => {
      limits.push(`${provider}: ${limit.safety} RPM (from ${limit.rpm} RPM limit)`);
    });
    const logMessage = `Rate limiter initialized with provider limits: ${limits.join(', ')}`;
    this.logger.log(logMessage);
    console.log(`[RateLimiterService] ${logMessage}`);
  }

  /**
   * Get rate limit for a specific provider
   */
  private getProviderLimit(provider: string): { rpm: number; safety: number } {
    const limit = this.providerLimits.get(provider);
    if (!limit) {
      this.logger.warn(
        `No rate limit configured for provider ${provider}, using default (10 RPM, 8 safety)`,
      );
      return { rpm: 10, safety: 8 };
    }
    return limit;
  }

  /**
   * Acquire permission to make a request
   * Waits if necessary to ensure we don't exceed rate limits
   * Uses atomic increment-and-check to prevent race conditions
   * Also checks for cooldown periods after 429 errors
   * 
   * @param provider Provider name (e.g., 'google', 'groq', 'openrouter')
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

    // Get provider-specific limits
    const limit = this.getProviderLimit(provider);
    const safetyMargin = limit.safety;

    const key = this.getRateLimitKey(provider);
    const startTime = Date.now();

    while (Date.now() - startTime < this.maxWaitTimeMs) {
      // Atomically increment and check - prevents race conditions
      const newCount = await this.redisService.increment(key, this.windowSeconds);
      
      this.logger.debug(
        `Rate limit check: ${newCount}/${safetyMargin} (provider: ${provider}, key: ${key})`,
      );
      
      if (newCount <= safetyMargin) {
        // We're under the limit, proceed
        if (newCount > safetyMargin * 0.8) {
          this.logger.warn(
            `Rate limit approaching for ${provider}: ${newCount}/${safetyMargin} requests in current window`,
          );
        }
        return;
      }

      // We're over the limit, decrement back and wait
      await this.decrement(key);
      const waitTime = this.calculateWaitTime(newCount, safetyMargin);
      
      this.logger.warn(
        `Rate limit exceeded for ${provider} (${newCount}/${safetyMargin}). Waiting ${waitTime}ms before retry...`,
      );
      
      await this.delay(Math.min(waitTime, this.checkIntervalMs));
    }

    // Surface acquisition starvation as a typed transient provider failure so
    // the adapter can fail over instead of treating it as a deterministic bug.
    throw new LLMRateLimiterTimeoutError(
      provider,
      `Rate limit acquisition timeout for ${provider}: Could not acquire permission within ${this.maxWaitTimeMs}ms`,
    );
  }

  async acquireConcurrency(args: {
    provider: string;
    tenantId?: string;
    tenantTier?: string;
    fallback?: boolean;
  }): Promise<{ release: () => Promise<void> }> {
    const provider = args.provider;
    const tenantTier = this.normalizeTenantTier(args.tenantTier);
    const providerKey = this.getProviderConcurrencyKey(provider);
    const tenantKey = args.tenantId ? this.getTenantConcurrencyKey(args.tenantId) : null;
    const fallbackKey = args.fallback ? this.getFallbackConcurrencyKey(provider) : null;
    const providerLimit = this.getProviderConcurrencyLimit(provider);
    const tenantLimit = this.getTenantConcurrencyLimit(tenantTier);
    const fallbackLimit = fallbackKey ? this.getFallbackConcurrencyLimit(provider) : null;
    const labels = {
      provider,
      tenant_id: args.tenantId ?? 'unknown',
      tier: tenantTier,
      fallback: String(args.fallback === true),
    };
    const startTime = Date.now();
    const acquiredKeys: string[] = [];

    while (Date.now() - startTime < this.maxWaitTimeMs) {
      const acquired = await this.tryAcquireConcurrencyKeys([
        { key: providerKey, limit: providerLimit },
        ...(tenantKey ? [{ key: tenantKey, limit: tenantLimit }] : []),
        ...(fallbackKey && fallbackLimit ? [{ key: fallbackKey, limit: fallbackLimit }] : []),
      ]);

      if (acquired.ok) {
        acquiredKeys.push(...acquired.keys);
        this.metrics?.increment('llm_concurrency_acquired_total', labels);
        this.metrics?.setGauge?.('llm_concurrency_provider_inflight', acquired.counts[providerKey] ?? 0, {
          provider,
        });
        if (tenantKey) {
          this.metrics?.setGauge?.('llm_concurrency_tenant_inflight', acquired.counts[tenantKey] ?? 0, {
            tenant_id: args.tenantId,
            tier: tenantTier,
          });
        }
        let released = false;
        return {
          release: async () => {
            if (released) return;
            released = true;
            await Promise.all(acquiredKeys.map((key) => this.redisService.decrement(key)));
            this.metrics?.increment('llm_concurrency_released_total', labels);
          },
        };
      }

      this.metrics?.increment('llm_concurrency_blocked_total', {
        ...labels,
        scope: acquired.blockedScope ?? 'unknown',
      });
      await this.delay(this.checkIntervalMs);
    }

    this.metrics?.increment('llm_concurrency_timeout_total', labels);
    throw new LLMRateLimiterTimeoutError(
      provider,
      `LLM concurrency acquisition timeout for ${provider} tenant ${args.tenantId ?? 'unknown'}`,
    );
  }

  private async tryAcquireConcurrencyKeys(
    entries: Array<{ key: string; limit: number }>,
  ): Promise<
    | { ok: true; keys: string[]; counts: Record<string, number> }
    | { ok: false; blockedScope?: string }
  > {
    const acquiredKeys: string[] = [];
    const counts: Record<string, number> = {};

    for (const entry of entries) {
      const count = await this.redisService.increment(
        entry.key,
        this.concurrencyLeaseTtlSeconds,
      );
      acquiredKeys.push(entry.key);
      counts[entry.key] = count;

      if (count > entry.limit) {
        await Promise.all(acquiredKeys.map((key) => this.redisService.decrement(key)));
        return { ok: false, blockedScope: this.concurrencyScopeFromKey(entry.key) };
      }
    }

    return { ok: true, keys: acquiredKeys, counts };
  }

  private getTenantConcurrencyLimit(tier: string): number {
    const envName = `LLM_TENANT_CONCURRENCY_${tier.toUpperCase()}`;
    const configured = this.configService.get<string>(envName);
    const parsed = configured ? parseInt(configured, 10) : Number.NaN;
    if (Number.isFinite(parsed) && parsed > 0) return parsed;

    const defaults: Record<string, number> = {
      free: 1,
      basic: 2,
      premium: 4,
      enterprise: 8,
    };
    return defaults[tier] ?? defaults.free!;
  }

  private getProviderConcurrencyLimit(provider: string): number {
    return this.providerConcurrencyLimits.get(provider) ?? 2;
  }

  private getFallbackConcurrencyLimit(provider: string): number {
    return this.fallbackConcurrencyLimits.get(provider) ?? 1;
  }

  private normalizeTenantTier(tier?: string): string {
    const normalized = (tier ?? 'free').toLowerCase();
    return ['free', 'basic', 'premium', 'enterprise'].includes(normalized)
      ? normalized
      : 'free';
  }

  private getProviderConcurrencyKey(provider: string): string {
    return `llm:concurrency:provider:${provider}`;
  }

  private getFallbackConcurrencyKey(provider: string): string {
    return `llm:concurrency:fallback:${provider}`;
  }

  private getTenantConcurrencyKey(tenantId: string): string {
    return `llm:concurrency:tenant:${tenantId}`;
  }

  private concurrencyScopeFromKey(key: string): string {
    if (key.includes(':provider:')) return 'provider';
    if (key.includes(':tenant:')) return 'tenant';
    if (key.includes(':fallback:')) return 'fallback';
    return 'unknown';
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
    const limit = this.getProviderLimit(provider);
    return Math.max(0, limit.safety - current);
  }

  /**
   * Calculate wait time based on current count
   * Uses exponential backoff with jitter
   */
  private calculateWaitTime(currentCount: number, safetyMargin: number): number {
    const overLimit = currentCount - safetyMargin;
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

