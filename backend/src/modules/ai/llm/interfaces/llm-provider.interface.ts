import {
  ChatParams,
  ChatResponse,
  EmbedParams,
  EmbedResponse,
  LLMProviderName,
} from '../types/llm.types';

export interface LLMProviderCapabilities {
  jsonObject: boolean;
  jsonSchema: boolean;
  strictJsonSchema: boolean;
  toolCalls: boolean;
}

export interface LLMProvider {
  chat(params: ChatParams): Promise<ChatResponse>;
  embed(params: EmbedParams): Promise<EmbedResponse>;
  getProviderName(): LLMProviderName;
  getCapabilities(): LLMProviderCapabilities;
  checkHealth(): Promise<{
    healthy: boolean;
    responseTimeMs?: number;
    error?: string;
  }>;
}
