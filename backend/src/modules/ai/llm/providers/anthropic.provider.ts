import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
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
export class AnthropicProvider implements LLMProvider {
  private readonly logger = new Logger(AnthropicProvider.name);
  private client?: Anthropic;
  private readonly defaultChatModel!: string;
  private readonly timeout = 30000;

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('ANTHROPIC_API_KEY');
    if (!apiKey) {
      this.logger.warn('ANTHROPIC_API_KEY not configured. Anthropic provider will be disabled.');
      return;
    }

    this.defaultChatModel = this.configService.get<string>('ANTHROPIC_MODEL') || 'claude-sonnet-3.5';

    this.client = new Anthropic({
      apiKey,
      timeout: this.timeout,
      maxRetries: 0,
    });
  }

  getProviderName(): LLMProviderName {
    return 'anthropic';
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    if (!this.client) {
      throw new LLMProviderError('Anthropic client not initialized', 'anthropic');
    }

    try {
      const model = params.model || this.defaultChatModel;
      const systemMessage = params.messages.find((msg) => msg.role === 'system');
      const userMessages = params.messages.filter((msg) => msg.role !== 'system');

      const response = await this.client.messages.create({
        model,
        max_tokens: params.max_tokens || 4096,
        temperature: params.temperature,
        system: systemMessage?.content,
        messages: userMessages.map((msg) => ({
          role: msg.role === 'assistant' ? 'assistant' : 'user',
          content: msg.content,
        })),
      });

      const content = response.content[0]?.type === 'text' ? response.content[0].text : '';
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
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async embed(_params: EmbedParams): Promise<EmbedResponse> {
    throw new LLMProviderError(
      'Anthropic does not support embeddings. Use OpenAI or Google provider.',
      'anthropic',
    );
  }

  async checkHealth(): Promise<{ healthy: boolean; responseTimeMs?: number; error?: string }> {
    if (!this.client) {
      return { healthy: false, error: 'Client not initialized' };
    }

    try {
      const startTime = Date.now();
      await this.client.messages.create({
        model: 'claude-3-haiku-20240307',
        max_tokens: 10,
        messages: [{ role: 'user', content: 'test' }],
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

  private handleError(error: any): Error {
    if (error.code === 'ECONNABORTED' || error.message?.includes('timeout')) {
      return new LLMTimeoutError('anthropic', this.timeout, error);
    }

    if (error.status === 429) {
      const retryAfter = error.response?.headers?.['retry-after'];
      return new LLMRateLimitError('anthropic', retryAfter ? parseInt(retryAfter) : undefined, error);
    }

    if (error.status === 503 || error.status === 502 || error.status === 500) {
      return new LLMServiceUnavailableError('anthropic', error);
    }

    if (error.status >= 400 && error.status < 500) {
      return new LLMValidationError('anthropic', error.message || 'Validation error', error.status, error);
    }

    return new LLMProviderError(
      error.message || 'Unknown error',
      'anthropic',
      error.status,
      error,
    );
  }
}

