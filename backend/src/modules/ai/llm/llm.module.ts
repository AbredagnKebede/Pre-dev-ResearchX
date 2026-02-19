import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../../../common/prisma/prisma.module';
import { RedisModule } from '../../../common/redis/redis.module';
//import { OpenAIProvider } from './providers/openai.provider';
//import { AnthropicProvider } from './providers/anthropic.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { GroqProvider } from './providers/groq.provider';
import { OpenRouterProvider } from './providers/openrouter.provider';
import { LLMAdapterService } from './services/llm-adapter.service';
import { TokenUsageService } from './services/token-usage.service';
import { RateLimiterService } from './services/rate-limiter.service';
import { ModelSelectorService } from './services/model-selector.service';

@Module({
  imports: [ConfigModule, PrismaModule, RedisModule],
  providers: [
    //OpenAIProvider,
    //AnthropicProvider,
    GeminiProvider,
    GroqProvider,
    OpenRouterProvider,
    RateLimiterService,
    ModelSelectorService,
    LLMAdapterService,
    TokenUsageService,
  ],
  exports: [LLMAdapterService],
})
export class LLMModule {}

