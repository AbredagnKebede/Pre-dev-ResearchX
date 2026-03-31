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
  LLMResourceLimitError,
  LLMServiceUnavailableError,
  LLMTimeoutError,
  LLMValidationError,
} from '../errors/llm.errors';
import { GEMINI_CHAT, GEMINI_EMBED } from '../constants/model-ids';

@Injectable()
export class GeminiProvider implements LLMProvider {
  private readonly logger = new Logger(GeminiProvider.name);
  private client: GoogleGenerativeAI | null = null;
  private readonly defaultChatModel!: string;
  private readonly defaultEmbedModel = GEMINI_EMBED;
  private readonly timeout = 30000;

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY');
    if (!apiKey) {
      this.logger.warn('GEMINI_API_KEY not configured. Gemini provider will be disabled.');
      return;
    }

    this.defaultChatModel = this.configService.get<string>('GEMINI_MODEL') || GEMINI_CHAT.FLASH;

    this.client = new GoogleGenerativeAI(apiKey);
  }

  getProviderName(): LLMProviderName {
    return 'google';
  }

  getCapabilities() {
    return {
      jsonObject: true,
      jsonSchema: true,
      strictJsonSchema: false,
      toolCalls: false,
    };
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    if (!this.client) {
      throw new LLMProviderError('Gemini client not initialized', 'google');
    }

    const timeout = params.timeout || this.timeout;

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
      // Handle JSON response format for Gemini
      if (params.response_format?.type === 'json_object') {
        generationConfig.responseMimeType = 'application/json';
      }
      if (params.response_format?.type === 'json_schema') {
        generationConfig.responseMimeType = 'application/json';
        generationConfig.responseSchema = params.response_format.json_schema.schema;
      }
      const result = await Promise.race([
        genModel.generateContent({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig,
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Request timeout')), timeout),
        ),
      ]) as any;

      if (!result || !result.response) {
        throw new LLMProviderError('Invalid response from Gemini API', 'google');
      }

      const response = result.response;
      
      // Extract content directly from response structure to avoid potential SDK issues
      let content = '';
      try {
        // Try extracting from candidates first (most reliable)
        const candidates = response.candidates || [];
        if (candidates.length > 0 && candidates[0]?.content?.parts) {
          const parts = candidates[0].content.parts || [];
          content = parts.map((p: any) => p.text || '').join('');
        }
        // Fallback to text() method if candidates extraction fails
        if (!content && typeof response.text === 'function') {
          content = response.text() || '';
        } else if (!content && typeof response.text === 'string') {
          content = response.text;
        }
      } catch (err: any) {
        this.logger.warn(`Error extracting content: ${err.message}`);
        // Last resort: try text() method
        try {
          if (response.text && typeof response.text === 'function') {
            content = response.text();
          }
        } catch (textErr) {
          content = '';
        }
      }
      
      // Safely extract usage metadata - it's a property, not a function
      let usageMetadata: any = null;
      try {
        // Check result.usageMetadata first (might be at top level)
        if (result.usageMetadata && typeof result.usageMetadata !== 'function') {
          usageMetadata = result.usageMetadata;
        }
        // Then check response.usageMetadata
        else if (response.usageMetadata && typeof response.usageMetadata !== 'function') {
          usageMetadata = response.usageMetadata;
        }
        // Try accessing via getter if it exists
        else if (response && 'usageMetadata' in response) {
          const um = (response as any).usageMetadata;
          if (um && typeof um !== 'function') {
            usageMetadata = um;
          }
        }
      } catch (err: any) {
        this.logger.debug(`Could not extract usage metadata: ${err.message}, using defaults`);
      }

      // Extract model name safely
      let modelName = model;
      try {
        if (response.model) {
          modelName = response.model;
        } else if (result.model) {
          modelName = result.model;
        }
      } catch (err) {
        // Use default model
      }

      return {
        content,
        usage: {
          prompt_tokens: usageMetadata?.promptTokenCount || usageMetadata?.promptTokens || 0,
          completion_tokens: usageMetadata?.candidatesTokenCount || usageMetadata?.completionTokens || 0,
          total_tokens: usageMetadata?.totalTokenCount || usageMetadata?.totalTokens || 0,
        },
        model: modelName,
        provider: 'google',
        finish_reason: response.candidates?.[0]?.finishReason,
      };
    } catch (error: any) {
      // Log detailed error information to help diagnose the issue
      if (error.message?.includes('usageMetadata')) {
        this.logger.error(
          `UsageMetadata error details: ${JSON.stringify({
            message: error.message,
            stack: error.stack,
            errorType: error.constructor?.name,
            hasResponse: !!error.response,
            errorKeys: error ? Object.keys(error) : [],
          })}`,
        );
      }
      throw this.handleError(error, timeout);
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
        const timeout = this.timeout; // Embed doesn't have params, use default
        const result = await Promise.race([
          embedModel.embedContent({ content: { parts: [{ text: input }], role: 'user' } }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Request timeout')), timeout),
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
      const model = this.client.getGenerativeModel({ model: GEMINI_CHAT.FLASH });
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

  private handleError(error: any, timeout?: number): Error {
    const effectiveTimeout = timeout || this.timeout;
    const errorMessage = error.message?.toLowerCase() || '';
    const errorCode = error.code?.toLowerCase() || '';

    // Network errors - check first before status codes
    // These indicate connectivity issues that should be retried
    const isNetworkError =
      errorCode === 'econnaborted' ||
      errorCode === 'econnrefused' ||
      errorCode === 'enotfound' ||
      errorCode === 'etimedout' ||
      errorCode === 'econnreset' ||
      errorMessage.includes('fetch failed') ||
      errorMessage.includes('network') ||
      errorMessage.includes('timeout') ||
      errorMessage.includes('connection') ||
      errorMessage.includes('econnrefused') ||
      errorMessage.includes('enotfound') ||
      errorMessage.includes('etimedout');

    if (isNetworkError) {
      // Timeout-specific errors
      if (errorCode === 'econnaborted' || errorCode === 'etimedout' || errorMessage.includes('timeout')) {
        return new LLMTimeoutError('google', effectiveTimeout, error);
      }
      // Other network errors (connection refused, DNS failure, etc.)
      return new LLMServiceUnavailableError('google', error);
    }

    if (error.status === 429) {
      const retryAfter = error.response?.headers?.['retry-after'];
      return new LLMRateLimitError('google', retryAfter ? parseInt(retryAfter) : undefined, error);
    }

    if (error.status === 413) {
      const isTokenLimit = error.message?.includes('token') ||
                           error.message?.includes('TPM') ||
                           error.message?.includes('size');
      return new LLMResourceLimitError(
        'google',
        isTokenLimit ? 'tokens' : 'size',
        413,
        error,
      );
    }

    if (error.status === 504) {
      return new LLMTimeoutError('google', effectiveTimeout, error);
    }

    if (error.status === 503 || error.status === 502 || error.status === 500) {
      return new LLMServiceUnavailableError('google', error);
    }

    if (error.status === 409) {
      return new LLMResourceLimitError('google', 'quota', 409, error);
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

