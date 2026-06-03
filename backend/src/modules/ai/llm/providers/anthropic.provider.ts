import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { LLMProvider } from '../interfaces/llm-provider.interface';
import {
  ChatParams,
  ChatResponse,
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
export class AnthropicProvider implements LLMProvider {
  private readonly logger = new Logger(AnthropicProvider.name);
  private client?: Anthropic;
  private readonly defaultChatModel!: string;
  private readonly timeout = 30000;

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('ANTHROPIC_API_KEY');
    if (!apiKey) {
      this.logger.warn(
        'ANTHROPIC_API_KEY not configured. Anthropic provider will be disabled.'
      );
      return;
    }

    this.defaultChatModel =
      this.configService.get<string>('ANTHROPIC_MODEL') || 'claude-opus-4-8';

    this.client = new Anthropic({
      apiKey,
      timeout: this.timeout,
      maxRetries: 0,
    });
  }

  getProviderName(): LLMProviderName {
    return 'anthropic';
  }

  getCapabilities() {
    return {
      jsonObject: false,
      jsonSchema: false,
      strictJsonSchema: false,
      toolCalls: true,
    };
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    if (!this.client) {
      throw new LLMProviderError(
        'Anthropic client not initialized',
        'anthropic'
      );
    }

    try {
      const model = params.model || this.defaultChatModel;
      const timeout = params.timeout || this.timeout;
      const systemMessage = params.messages.find(msg => msg.role === 'system');
      const userMessages = params.messages.filter(msg => msg.role !== 'system');

      // Use AbortController for per-request timeout if custom timeout is provided
      const controller = params.timeout ? new AbortController() : undefined;
      const timeoutId = params.timeout
        ? setTimeout(() => controller?.abort(), timeout)
        : undefined;

      const response = await this.client.messages.create(
        {
          model,
          max_tokens: params.max_tokens || 4096,
          temperature: params.temperature,
          system: systemMessage?.content,
          messages: userMessages.map(msg => ({
            role: msg.role === 'assistant' ? 'assistant' : 'user',
            content: msg.content,
          })),
          tools: params.tools?.map(tool => ({
            name: tool.function.name,
            description: tool.function.description,
            input_schema: tool.function.parameters,
          })) as Anthropic.Tool[],
        },
        { signal: controller?.signal }
      );

      if (timeoutId) {
        clearTimeout(timeoutId);
      }

      const content =
        response.content[0]?.type === 'text' ? response.content[0].text : '';
      const usage = response.usage;

      return {
        content,
        usage: {
          prompt_tokens: usage.input_tokens,
          completion_tokens: usage.output_tokens,
          total_tokens: usage.input_tokens + usage.output_tokens,
        },
        model: response.model,
        provider: 'anthropic',
      };
    } catch (error: unknown) {
      throw this.handleError(error, params.timeout);
    }
  }

  async embed(): Promise<EmbedResponse> {
    throw new LLMProviderError(
      'Anthropic does not support embeddings. Use OpenAI or Google provider.',
      'anthropic'
    );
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
      await this.client.messages.create({
        model: 'claude-haiku-4-5',
        max_tokens: 10,
        messages: [{ role: 'user', content: 'test' }],
      });
      const responseTimeMs = Date.now() - startTime;
      return { healthy: true, responseTimeMs };
    } catch (error: unknown) {
      const e = toProviderError(error);
      if (e.status === 401 || e.status === 403) {
        return { healthy: false, error: 'Invalid API key' };
      }
      return {
        healthy: false,
        error: e.message || 'Health check failed',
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
      return new LLMTimeoutError('anthropic', effectiveTimeout, cause);
    }

    if (e.status === 429) {
      const retryAfter = e.response?.headers?.['retry-after'];
      return new LLMRateLimitError(
        'anthropic',
        typeof retryAfter === 'string' ? parseInt(retryAfter) : undefined,
        cause
      );
    }

    if (e.status === 503 || e.status === 502 || e.status === 500) {
      return new LLMServiceUnavailableError('anthropic', cause);
    }

    if (e.status !== undefined && e.status >= 400 && e.status < 500) {
      return new LLMValidationError(
        'anthropic',
        e.message || 'Validation error',
        e.status,
        cause
      );
    }

    return new LLMProviderError(
      e.message || 'Unknown error',
      'anthropic',
      e.status,
      cause
    );
  }
}
