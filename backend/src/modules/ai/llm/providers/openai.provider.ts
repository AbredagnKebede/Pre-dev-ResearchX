import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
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
export class OpenAIProvider implements LLMProvider {
  private readonly logger = new Logger(OpenAIProvider.name);
  private client?: OpenAI;
  private readonly defaultChatModel!: string;
  private readonly defaultEmbedModel = 'text-embedding-3-small';
  private readonly timeout = 30000;

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('OPENAI_API_KEY');
    if (!apiKey) {
      this.logger.warn('OPENAI_API_KEY not configured. OpenAI provider will be disabled.');
      return;
    }

    this.defaultChatModel = this.configService.get<string>('OPENAI_MODEL') || 'gpt-4-turbo';

    this.client = new OpenAI({
      apiKey,
      timeout: this.timeout,
      maxRetries: 0,
    });
  }

  getProviderName(): LLMProviderName {
    return 'openai';
  }

  getCapabilities() {
    return {
      jsonObject: true,
      jsonSchema: true,
      strictJsonSchema: true,
      toolCalls: true,
    };
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    if (!this.client) {
      throw new LLMProviderError('OpenAI client not initialized', 'openai');
    }

    try {
      const model = params.model || this.defaultChatModel;
      const timeout = params.timeout || this.timeout;
      
      // Use AbortController for per-request timeout if custom timeout is provided
      const controller = params.timeout ? new AbortController() : undefined;
      const timeoutId = params.timeout 
        ? setTimeout(() => controller?.abort(), timeout)
        : undefined;

      const response = await this.client.chat.completions.create(
        {
          model,
          messages: params.messages.map((msg) => ({
            role: msg.role,
            content: msg.content,
          })),
          temperature: params.temperature,
          max_tokens: params.max_tokens,
          response_format: params.response_format as any,
          tools: params.tools as any,
          tool_choice: params.tool_choice as any,
        },
        { signal: controller?.signal },
      );

      if (timeoutId) {
        clearTimeout(timeoutId);
      }

      const content = response.choices[0]?.message?.content || '';
      const usage = response.usage;

      return {
        content,
        usage: {
          prompt_tokens: usage?.prompt_tokens || 0,
          completion_tokens: usage?.completion_tokens || 0,
          total_tokens: usage?.total_tokens || 0,
        },
        model: response.model,
        provider: 'openai',
        tool_calls: response.choices[0]?.message?.tool_calls as any,
        finish_reason: response.choices[0]?.finish_reason ?? undefined,
      };
    } catch (error: any) {
      throw this.handleError(error, params.timeout);
    }
  }

  async embed(params: EmbedParams): Promise<EmbedResponse> {
    if (!this.client) {
      throw new LLMProviderError('OpenAI client not initialized', 'openai');
    }

    try {
      const model = params.model || this.defaultEmbedModel;
      const input = Array.isArray(params.input) ? params.input : [params.input];

      const response = await this.client.embeddings.create({
        model,
        input,
      });

      const embeddings = response.data.map((item) => item.embedding);
      const usage = response.usage;

      return {
        embeddings,
        usage: {
          total_tokens: usage?.total_tokens || 0,
        },
        model: response.model,
        provider: 'openai',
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
      await this.client.models.list();
      const responseTimeMs = Date.now() - startTime;
      return { healthy: true, responseTimeMs };
    } catch (error: any) {
      return {
        healthy: false,
        error: error.message || 'Health check failed',
      };
    }
  }

  private handleError(error: any, timeout?: number): Error {
    const effectiveTimeout = timeout || this.timeout;
    if (error.code === 'ECONNABORTED' || error.message?.includes('timeout') || error.name === 'AbortError') {
      return new LLMTimeoutError('openai', effectiveTimeout, error);
    }

    if (error.status === 429) {
      const retryAfter = error.response?.headers?.['retry-after'];
      return new LLMRateLimitError('openai', retryAfter ? parseInt(retryAfter) : undefined, error);
    }

    if (error.status === 503 || error.status === 502 || error.status === 500) {
      return new LLMServiceUnavailableError('openai', error);
    }

    if (error.status >= 400 && error.status < 500) {
      return new LLMValidationError('openai', error.message || 'Validation error', error.status, error);
    }

    return new LLMProviderError(
      error.message || 'Unknown error',
      'openai',
      error.status,
      error,
    );
  }
}

