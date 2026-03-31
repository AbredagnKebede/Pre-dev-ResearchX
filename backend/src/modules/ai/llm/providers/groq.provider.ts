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
  LLMResourceLimitError,
  LLMServiceUnavailableError,
  LLMTimeoutError,
  LLMValidationError,
} from '../errors/llm.errors';
import { GROQ_CHAT } from '../constants/model-ids';

@Injectable()
export class GroqProvider implements LLMProvider {
  private readonly logger = new Logger(GroqProvider.name);
  private client?: OpenAI;
  private readonly defaultChatModel: string;
  private readonly timeout = 30000;
  private readonly baseURL = 'https://api.groq.com/openai/v1';

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('GROQ_API_KEY');
    if (!apiKey) {
      this.logger.warn('GROQ_API_KEY not configured. Groq provider will be disabled.');
      this.defaultChatModel = GROQ_CHAT.SMALL;
      return;
    }

    this.defaultChatModel =
      this.configService.get<string>('GROQ_MODEL') || GROQ_CHAT.SMALL;

    this.client = new OpenAI({
      apiKey,
      baseURL: this.baseURL,
      timeout: this.timeout,
      maxRetries: 0,
    });
  }

  getProviderName(): LLMProviderName {
    return 'groq';
  }

  getCapabilities() {
    return {
      jsonObject: true,
      jsonSchema: false,
      strictJsonSchema: false,
      toolCalls: false,
    };
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    if (!this.client) {
      throw new LLMProviderError('Groq client not initialized', 'groq');
    }

    const timeout = params.timeout || this.timeout;
    const controller = params.timeout ? new AbortController() : undefined;
    const timeoutId = params.timeout
      ? setTimeout(() => controller?.abort(), timeout)
      : undefined;

    try {
      const model = params.model || this.defaultChatModel;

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

      if (!response.choices || response.choices.length === 0) {
        throw new LLMProviderError('No choices returned from Groq API', 'groq');
      }

      const content = response.choices[0]?.message?.content || '';
      const usage = response.usage;

      if (!content) {
        this.logger.warn('Empty content returned from Groq API');
      }

      return {
        content,
        usage: {
          prompt_tokens: usage?.prompt_tokens || 0,
          completion_tokens: usage?.completion_tokens || 0,
          total_tokens: usage?.total_tokens || 0,
        },
        model: response.model,
        provider: 'groq',
        tool_calls: response.choices[0]?.message?.tool_calls as any,
        finish_reason: response.choices[0]?.finish_reason ?? undefined,
      };
    } catch (error: any) {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      throw this.handleError(error, params.timeout);
    }
  }

  async embed(_params: EmbedParams): Promise<EmbedResponse> {
    throw new LLMProviderError(
      'Groq does not support embeddings. Please use a different provider for embedding operations.',
      'groq',
      501,
    );
  }

  async checkHealth(): Promise<{ healthy: boolean; responseTimeMs?: number; error?: string }> {
    if (!this.client) {
      return { healthy: false, error: 'Client not initialized' };
    }

    try {
      const startTime = Date.now();
      await this.client.chat.completions.create({
        model: this.defaultChatModel,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 5,
      });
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

  private handleError(error: any, timeout?: number): Error {
    const effectiveTimeout = timeout || this.timeout;

    if (
      error.code === 'ECONNABORTED' ||
      error.code === 'ETIMEDOUT' ||
      error.message?.includes('timeout') ||
      error.message?.toLowerCase().includes('timed out') ||
      error.name === 'AbortError'
    ) {
      return new LLMTimeoutError('groq', effectiveTimeout, error);
    }

    if (error.status === 429) {
      const retryAfter = error.response?.headers?.['retry-after'] ||
        error.response?.headers?.['x-ratelimit-reset-requests'];
      const retryAfterSeconds = retryAfter
        ? this.parseRetryAfter(retryAfter)
        : undefined;
      return new LLMRateLimitError('groq', retryAfterSeconds, error);
    }

    if (error.status === 413) {
      // Request too large - check if it's token limit or size limit
      const isTokenLimit = error.message?.includes('TPM') ||
                           error.message?.includes('tokens per minute') ||
                           error.message?.includes('token');
      return new LLMResourceLimitError(
        'groq',
        isTokenLimit ? 'tokens' : 'size',
        413,
        error,
      );
    }

    if (error.status === 504) {
      return new LLMTimeoutError('groq', effectiveTimeout, error);
    }

    if (error.status === 503 || error.status === 502 || error.status === 500) {
      return new LLMServiceUnavailableError('groq', error);
    }

    if (error.status === 409) {
      return new LLMResourceLimitError('groq', 'quota', 409, error);
    }

    if (error.status >= 400 && error.status < 500) {
      return new LLMValidationError('groq', error.message || 'Validation error', error.status, error);
    }

    return new LLMProviderError(
      error.message || 'Unknown error',
      'groq',
      error.status,
      error,
    );
  }

  private parseRetryAfter(retryAfter: string | number): number | undefined {
    if (typeof retryAfter === 'number') {
      return retryAfter;
    }

    const str = String(retryAfter).trim();
    const match = str.match(/^(\d+)([smh])?$/i);
    if (!match || !match[1]) {
      return undefined;
    }

    const value = parseInt(match[1], 10);
    const unit = match[2]?.toLowerCase();

    switch (unit) {
      case 's':
        return value;
      case 'm':
        return value * 60;
      case 'h':
        return value * 3600;
      default:
        return value;
    }
  }
}
