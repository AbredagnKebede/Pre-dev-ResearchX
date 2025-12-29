import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { LLMProvider } from '../interfaces/llm-provider.interface';
import {
  ChatParams,
  ChatResponse,
  EmbedParams,
  EmbedResponse,
  LLMProviderName,
} from '../types/llm.types';
import {
  LLMProviderError,
  LLMRateLimitError,
  LLMServiceUnavailableError,
  LLMTimeoutError,
  LLMValidationError,
} from '../errors/llm.errors';

@Injectable()
export class GeminiProvider implements LLMProvider {
  private readonly logger = new Logger(GeminiProvider.name);
  private client: GoogleGenerativeAI | null = null;
  private readonly defaultChatModel = 'gemini-2.5-flash';
  private readonly defaultEmbedModel = 'models/embedding-001';
  private readonly timeout = 30000;

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY') || 
                   this.configService.get<string>('GOOGLE_API_KEY');
    if (!apiKey) {
      this.logger.warn('GEMINI_API_KEY or GOOGLE_API_KEY not configured. Gemini provider will be disabled.');
      return;
    }

    this.client = new GoogleGenerativeAI(apiKey);
  }

  getProviderName(): LLMProviderName {
    return 'google';
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    if (!this.client) {
      throw new LLMProviderError('Gemini client not initialized', 'google');
    }

    try {
      const model = params.model || this.defaultChatModel;
      const genModel = this.client.getGenerativeModel({ model });

      const systemMessage = params.messages.find((msg) => msg.role === 'system');
      const conversationMessages = params.messages.filter((msg) => msg.role !== 'system');

      let prompt = '';
      if (systemMessage) {
        prompt += `System: ${systemMessage.content}\n\n`;
      }

      conversationMessages.forEach((msg) => {
        prompt += `${msg.role === 'assistant' ? 'Assistant' : 'User'}: ${msg.content}\n\n`;
      });

      const generationConfig: any = {};
      if (params.temperature !== undefined) {
        generationConfig.temperature = params.temperature;
      }
      if (params.max_tokens) {
        generationConfig.maxOutputTokens = params.max_tokens;
      }

      const result = await Promise.race([
        genModel.generateContent({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig,
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Request timeout')), this.timeout),
        ),
      ]) as any;

      const response = result.response;
      const content = response.text() || '';
      const usageMetadata = response.usageMetadata();

      return {
        content,
        usage: {
          prompt_tokens: usageMetadata?.promptTokenCount || 0,
          completion_tokens: usageMetadata?.candidatesTokenCount || 0,
          total_tokens: usageMetadata?.totalTokenCount || 0,
        },
        model: response.model || model,
        provider: 'google',
      };
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async embed(params: EmbedParams): Promise<EmbedResponse> {
    if (!this.client) {
      throw new LLMProviderError('Gemini client not initialized', 'google');
    }

    try {
      const model = params.model || this.defaultEmbedModel;
      const embedModel = this.client.getGenerativeModel({ model });

      const inputs = Array.isArray(params.input) ? params.input : [params.input];
      const embeddings: number[][] = [];
      let totalTokens = 0;

      for (const input of inputs) {
        const result = await Promise.race([
          embedModel.embedContent({ content: { parts: [{ text: input }], role: 'user' } }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Request timeout')), this.timeout),
          ),
        ]) as any;

        const embedding = result.embedding?.values || [];
        embeddings.push(embedding);
        totalTokens += embedding.length || 0;
      }

      return {
        embeddings,
        usage: {
          total_tokens: totalTokens,
        },
        model,
        provider: 'google',
      };
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async checkHealth(): Promise<{ healthy: boolean; responseTimeMs?: number; error?: string }> {
    if (!this.client) {
      return { healthy: false, error: 'Client not initialized' };
    }

    try {
      const startTime = Date.now();
      const model = this.client.getGenerativeModel({ model: 'gemini-pro' });
      await model.generateContent('test');
      const responseTimeMs = Date.now() - startTime;
      return { healthy: true, responseTimeMs };
    } catch (error: any) {
      if (error.status === 401 || error.status === 403) {
        return { healthy: false, error: 'Invalid API key' };
      }
      return {
        healthy: false,
        error: error.message || 'Health check failed',
      };
    }
  }

  private handleError(error: any): Error {
    if (error.code === 'ECONNABORTED' || error.message?.includes('timeout')) {
      return new LLMTimeoutError('google', this.timeout, error);
    }

    if (error.status === 429) {
      const retryAfter = error.response?.headers?.['retry-after'];
      return new LLMRateLimitError('google', retryAfter ? parseInt(retryAfter) : undefined, error);
    }

    if (error.status === 503 || error.status === 502 || error.status === 500) {
      return new LLMServiceUnavailableError('google', error);
    }

    if (error.status >= 400 && error.status < 500) {
      return new LLMValidationError('google', error.message || 'Validation error', error.status, error);
    }

    return new LLMProviderError(
      error.message || 'Unknown error',
      'google',
      error.status,
      error,
    );
  }
}

