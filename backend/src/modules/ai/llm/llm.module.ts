import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../../../common/prisma/prisma.module';
//import { OpenAIProvider } from './providers/openai.provider';
//import { AnthropicProvider } from './providers/anthropic.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { LLMAdapterService } from './services/llm-adapter.service';
import { TokenUsageService } from './services/token-usage.service';

@Module({
  imports: [ConfigModule, PrismaModule],
  providers: [
    //OpenAIProvider,
    //AnthropicProvider,
    GeminiProvider,
    LLMAdapterService,
    TokenUsageService,
  ],
  exports: [LLMAdapterService],
})
export class LLMModule {}

