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
  toProviderError,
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
      this.logger.warn(
        'OPENAI_API_KEY not configured. OpenAI provider will be disabled.'
      );
      return;
    }

    this.defaultChatModel =
      this.configService.get<string>('OPENAI_MODEL') || 'gpt-4-turbo';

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
          messages: params.messages.map(msg => ({
            role: msg.role,
            content: msg.content,
          })),
          temperature: params.temperature,
          max_tokens: params.max_tokens,
          response_format:
            params.response_format as OpenAI.Chat.Completions.ChatCompletionCreateParams['response_format'],
          tools: params.tools as OpenAI.Chat.Completions.ChatCompletionTool[],
          tool_choice:
            params.tool_choice as OpenAI.Chat.Completions.ChatCompletionToolChoiceOption,
        },
        { signal: controller?.signal }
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
        tool_calls: response.choices[0]?.message
          ?.tool_calls as ChatResponse['tool_calls'],
        finish_reason: response.choices[0]?.finish_reason ?? undefined,
      };
    } catch (error: unknown) {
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

      const embeddings = response.data.map(item => item.embedding);
      const usage = response.usage;

      return {
        embeddings,
        usage: {
          total_tokens: usage?.total_tokens || 0,
        },
        model: response.model,
        provider: 'openai',
      };
    } catch (error: unknown) {
      throw this.handleError(error);
    }
  }

  async checkHealth(): Promise<{
    healthy: boolean;
    responseTimeMs?: number;
    error?: string;
  }> {
    if (!this.client) {
      return { healthy: false, error: 'Client not initialized' };
    }

    try {
      const startTime = Date.now();
      await this.client.models.list();
      const responseTimeMs = Date.now() - startTime;
      return { healthy: true, responseTimeMs };
    } catch (error: unknown) {
      return {
        healthy: false,
        error: toProviderError(error).message || 'Health check failed',
      };
    }
  }

  private handleError(error: unknown, timeout?: number): Error {
    const e = toProviderError(error);
    const cause = error instanceof Error ? error : undefined;
    const effectiveTimeout = timeout || this.timeout;
    if (
      e.code === 'ECONNABORTED' ||
      e.message?.includes('timeout') ||
      e.name === 'AbortError'
    ) {
      return new LLMTimeoutError('openai', effectiveTimeout, cause);
    }

    if (e.status === 429) {
      const retryAfter = e.response?.headers?.['retry-after'];
      return new LLMRateLimitError(
        'openai',
        typeof retryAfter === 'string' ? parseInt(retryAfter) : undefined,
        cause
      );
    }

    if (e.status === 503 || e.status === 502 || e.status === 500) {
      return new LLMServiceUnavailableError('openai', cause);
    }

    if (e.status !== undefined && e.status >= 400 && e.status < 500) {
      return new LLMValidationError(
        'openai',
        e.message || 'Validation error',
        e.status,
        cause
      );
    }

    return new LLMProviderError(
      e.message || 'Unknown error',
      'openai',
      e.status,
      cause
    );
  }
}
