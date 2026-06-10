import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PrismaModule } from '../../../common/prisma/prisma.module';
import { RedisModule } from '../../../common/redis/redis.module';
import { RedisService } from '../../../common/redis/redis.service';
//import { OpenAIProvider } from './providers/openai.provider';
//import { AnthropicProvider } from './providers/anthropic.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { GroqProvider } from './providers/groq.provider';
import { OpenRouterProvider } from './providers/openrouter.provider';
import { LLMAdapterService } from './services/llm-adapter.service';
import { TokenUsageService } from './services/token-usage.service';
import { RateLimiterService } from './services/rate-limiter.service';
import { ModelSelectorService } from './services/model-selector.service';
import {
  KeyPoolConfigLoader,
  type KeyPoolConfig,
} from './keypool/key-pool.config';
import { LLMKeyPoolService } from './keypool/key-pool.service';
import { KEY_POOL_CONFIG } from './keypool/key-pool.tokens';

export { KEY_POOL_CONFIG };

/**
 * Provider classes use a decorator-free constructor signature
 * (see `gemini.provider.ts` for the rationale) so we wire them through
 * explicit factory providers here instead of relying on `@Inject()` /
 * `@Optional()` parameter decorators. This keeps the same DI behaviour
 * inside the NestJS context while letting the bare classes compile under
 * worker tsconfigs that don't enable `experimentalDecorators`.
 */
@Module({
  imports: [ConfigModule, PrismaModule, RedisModule],
  providers: [
    //OpenAIProvider,
    //AnthropicProvider,
    {
      provide: KEY_POOL_CONFIG,
      useFactory: (): KeyPoolConfig => KeyPoolConfigLoader.load(process.env),
    },
    {
      provide: LLMKeyPoolService,
      useFactory: (redis: RedisService, config: KeyPoolConfig) =>
        new LLMKeyPoolService({
          redis: redis.getClient(),
          config,
        }),
      inject: [RedisService, KEY_POOL_CONFIG],
    },
    {
      provide: GeminiProvider,
      useFactory: (
        cs: ConfigService,
        keyPool: LLMKeyPoolService,
        cfg: KeyPoolConfig
      ) => new GeminiProvider(cs, keyPool, cfg),
      inject: [ConfigService, LLMKeyPoolService, KEY_POOL_CONFIG],
    },
    {
      provide: GroqProvider,
      useFactory: (
        cs: ConfigService,
        keyPool: LLMKeyPoolService,
        cfg: KeyPoolConfig
      ) => new GroqProvider(cs, keyPool, cfg),
      inject: [ConfigService, LLMKeyPoolService, KEY_POOL_CONFIG],
    },
    {
      provide: OpenRouterProvider,
      useFactory: (
        cs: ConfigService,
        keyPool: LLMKeyPoolService,
        cfg: KeyPoolConfig
      ) => new OpenRouterProvider(cs, keyPool, cfg),
      inject: [ConfigService, LLMKeyPoolService, KEY_POOL_CONFIG],
    },
    RateLimiterService,
    ModelSelectorService,
    {
      provide: LLMAdapterService,
      useFactory: (
        gemini: GeminiProvider,
        groq: GroqProvider,
        openrouter: OpenRouterProvider,
        tokenUsage: TokenUsageService,
        rateLimiter: RateLimiterService,
        modelSelector: ModelSelectorService,
        keyPool: LLMKeyPoolService
      ) => {
        const adapter = new LLMAdapterService(
          gemini,
          groq,
          openrouter,
          tokenUsage,
          rateLimiter,
          modelSelector
        );
        // Opt out of the legacy per-provider RPM gate only when the pool is
        // active AND the aggregate guard has been explicitly relaxed. Default
        // env (guard=true, the conservative soak setting) keeps both gates on.
        const aggregateGuard =
          (process.env.LLM_KEY_POOL_AGGREGATE_GUARD ?? 'true').toLowerCase() ===
          'true';
        adapter.setSkipLegacyRateLimit(keyPool.isEnabled() && !aggregateGuard);
        return adapter;
      },
      inject: [
        GeminiProvider,
        GroqProvider,
        OpenRouterProvider,
        TokenUsageService,
        RateLimiterService,
        ModelSelectorService,
        LLMKeyPoolService,
      ],
    },
    TokenUsageService,
  ],
  exports: [LLMAdapterService, LLMKeyPoolService, KEY_POOL_CONFIG],
})
export class LLMModule {}
