import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { LLMProvider } from '../interfaces/llm-provider.interface';
import { LLMProviderName } from '../types/llm.types';
import { OpenAIProvider } from '../providers/openai.provider';
import { AnthropicProvider } from '../providers/anthropic.provider';
import { GeminiProvider } from '../providers/gemini.provider';

@Injectable()
export class ProviderFactoryService {
  constructor(private configService: ConfigService) {}

  createProvider(providerName: LLMProviderName, apiKey?: string): LLMProvider | null {
    switch (providerName) {
      case 'openai': {
        const key = apiKey || this.configService.get<string>('OPENAI_API_KEY');
        if (!key) return null;

        const provider = new OpenAIProvider(this.configService);
        (provider as any).client = new OpenAI({
          apiKey: key,
          timeout: 30000,
          maxRetries: 0,
        });
        return provider;
      }

      case 'anthropic': {
        const key = apiKey || this.configService.get<string>('ANTHROPIC_API_KEY');
        if (!key) return null;

        const provider = new AnthropicProvider(this.configService);
        (provider as any).client = new Anthropic({
          apiKey: key,
          timeout: 30000,
          maxRetries: 0,
        });
        return provider;
      }

      case 'google': {
        const key = apiKey || 
                   this.configService.get<string>('GEMINI_API_KEY') || 
                   this.configService.get<string>('GOOGLE_API_KEY');
        if (!key) return null;

        const provider = new GeminiProvider(this.configService);
        (provider as any).client = new GoogleGenerativeAI(key);
        return provider;
      }

      default:
        return null;
    }
  }
}

