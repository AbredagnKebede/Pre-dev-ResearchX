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
import { OPENROUTER_CHAT, OPENROUTER_EMBED } from '../constants/model-ids';

@Injectable()
export class OpenRouterProvider implements LLMProvider {
  private readonly logger = new Logger(OpenRouterProvider.name);
  private client?: OpenAI;
  private readonly defaultChatModel: string;
  private readonly defaultEmbedModel = OPENROUTER_EMBED;
  private readonly timeout = 30000;
  private readonly baseURL = 'https://openrouter.ai/api/v1';
  private readonly httpReferer?: string;
  private readonly xTitle?: string;

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('OPENROUTER_API_KEY');
    if (!apiKey) {
      this.logger.warn('OPENROUTER_API_KEY not configured. OpenRouter provider will be disabled.');
      this.defaultChatModel = OPENROUTER_CHAT.SMALL;
      return;
    }

    this.defaultChatModel =
      this.configService.get<string>('OPENROUTER_MODEL') || OPENROUTER_CHAT.SMALL;

    this.httpReferer = this.configService.get<string>('OPENROUTER_HTTP_REFERER');
    this.xTitle = this.configService.get<string>('OPENROUTER_X_TITLE') || 'ResearchX';

    this.client = new OpenAI({
      apiKey,
      baseURL: this.baseURL,
      timeout: this.timeout,
      maxRetries: 0,
      defaultHeaders: {
        ...(this.httpReferer && { 'HTTP-Referer': this.httpReferer }),
        ...(this.xTitle && { 'X-Title': this.xTitle }),
      },
    });
  }

  getProviderName(): LLMProviderName {
    return 'openrouter';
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
      throw new LLMProviderError('OpenRouter client not initialized', 'openrouter');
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
        throw new LLMProviderError('No choices returned from OpenRouter API', 'openrouter');
      }

      const content = response.choices[0]?.message?.content || '';
      const usage = response.usage;

      if (!content) {
        this.logger.warn('Empty content returned from OpenRouter API');
      }

      return {
        content,
        usage: {
          prompt_tokens: usage?.prompt_tokens || 0,
          completion_tokens: usage?.completion_tokens || 0,
          total_tokens: usage?.total_tokens || 0,
        },
        model: response.model,
        provider: 'openrouter',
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

  async embed(params: EmbedParams): Promise<EmbedResponse> {
    if (!this.client) {
      throw new LLMProviderError('OpenRouter client not initialized', 'openrouter');
    }

    try {
      const model = params.model || this.defaultEmbedModel;
      const input = Array.isArray(params.input) ? params.input : [params.input];

      const response = await this.client.embeddings.create({
        model,
        input,
      });

      if (!response.data || response.data.length === 0) {
        throw new LLMProviderError('No embeddings returned from OpenRouter API', 'openrouter');
      }

      const embeddings = response.data.map((item) => {
        if (!item.embedding || item.embedding.length === 0) {
          throw new LLMProviderError('Empty embedding returned from OpenRouter API', 'openrouter');
        }
        return item.embedding;
      });

      const usage = response.usage;

      return {
        embeddings,
        usage: {
          total_tokens: usage?.total_tokens || 0,
        },
        model: response.model,
        provider: 'openrouter',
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
      const apiKey = this.configService.get<string>('OPENROUTER_API_KEY');
      if (!apiKey) {
        return { healthy: false, error: 'API key not configured' };
      }

      const response = await fetch(`${this.baseURL}/key`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          ...(this.httpReferer && { 'HTTP-Referer': this.httpReferer }),
          ...(this.xTitle && { 'X-Title': this.xTitle }),
        },
      });

      if (!response.ok) {
        return {
          healthy: false,
          error: `Health check failed: ${response.status} ${response.statusText}`,
        };
      }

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
      return new LLMTimeoutError('openrouter', effectiveTimeout, error);
    }

    if (error.status === 429) {
      const retryAfter = error.response?.headers?.['retry-after'];
      const retryAfterSeconds = retryAfter ? parseInt(retryAfter, 10) : undefined;
      return new LLMRateLimitError('openrouter', retryAfterSeconds, error);
    }

    if (error.status === 402) {
      return new LLMResourceLimitError(
        'openrouter',
        'credits',
        402,
        error,
      );
    }

    if (error.status === 413) {
      const isTokenLimit = error.message?.includes('token') ||
                           error.message?.includes('TPM') ||
                           error.message?.includes('size');
      return new LLMResourceLimitError(
        'openrouter',
        isTokenLimit ? 'tokens' : 'size',
        413,
        error,
      );
    }

    if (error.status === 504) {
      return new LLMTimeoutError('openrouter', effectiveTimeout, error);
    }

    if (error.status === 503 || error.status === 502 || error.status === 500) {
      return new LLMServiceUnavailableError('openrouter', error);
    }

    if (error.status === 409) {
      return new LLMResourceLimitError('openrouter', 'quota', 409, error);
    }

    if (error.status >= 400 && error.status < 500) {
      return new LLMValidationError(
        'openrouter',
        error.message || 'Validation error',
        error.status,
        error,
      );
    }

    return new LLMProviderError(
      error.message || 'Unknown error',
      'openrouter',
      error.status,
      error,
    );
  }
}
