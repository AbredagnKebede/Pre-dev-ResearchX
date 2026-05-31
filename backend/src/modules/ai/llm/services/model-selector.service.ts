import { Injectable } from '@nestjs/common';
import { LLMProviderName } from '../types/llm.types';
import {
  GEMINI_CHAT,
  GROQ_CHAT,
  GROQ_CHAT_HIERARCHY,
  OPENROUTER_CHAT,
  OPENROUTER_CHAT_FALLBACK_ORDER,
} from '../constants/model-ids';

export interface ModelSelectionOptions {
  structured?: boolean;
}

@Injectable()
export class ModelSelectorService {
  /**
   * Select appropriate model based on provider and token count
   *
   * @param provider Provider name
   * @param estimatedTokens Estimated token count for the request
   * @param currentModel Current model being used (for upgrade path)
   * @param options Optional hints (e.g. structured JSON output)
   * @returns Model name or null if no suitable model available
   */
  selectModel(
    provider: LLMProviderName,
    estimatedTokens: number,
    currentModel?: string,
    options?: ModelSelectionOptions
  ): string | null {
    switch (provider) {
      case 'groq':
        return this.selectGroqModel(
          estimatedTokens,
          currentModel,
          options?.structured
        );
      case 'google':
        return this.selectGeminiModel(estimatedTokens);
      case 'openrouter':
        return this.selectOpenRouterModel(estimatedTokens);
      default:
        return currentModel || null;
    }
  }

  /**
   * Get next larger model for a provider when current model fails with 413
   *
   * @param provider Provider name
   * @param currentModel Current model that failed
   * @returns Next larger model or null if no larger model available
   */
  getLargerModel(
    provider: LLMProviderName,
    currentModel: string
  ): string | null {
    switch (provider) {
      case 'groq':
        return this.getLargerGroqModel(currentModel);
      case 'google':
        return this.getLargerGeminiModel(currentModel);
      case 'openrouter':
        return this.getLargerOpenRouterModel(currentModel);
      default:
        return null;
    }
  }

  /**
   * Get fallback model when current model returns 404 (not found / no endpoint).
   * Used to retry with a different model on the same provider before failing over.
   */
  getFallbackModel(
    provider: LLMProviderName,
    currentModel: string
  ): string | null {
    switch (provider) {
      case 'openrouter':
        return this.getFallbackOpenRouterModel(currentModel);
      case 'groq':
      case 'google':
      default:
        return null;
    }
  }

  /**
   * Groq model selection based on token count
   *
   * Models and TPM limits:
   * - llama-3.1-8b-instant: 6K TPM
   * - llama-3.3-70b-versatile: 12K TPM
   * - meta-llama/llama-4-scout-17b-16e-instruct: 30K TPM
   */
  private selectGroqModel(
    tokens: number,
    currentModel?: string,
    structured?: boolean
  ): string | null {
    if (currentModel === GROQ_CHAT.LARGE) {
      return currentModel;
    }
    if (currentModel === GROQ_CHAT.MEDIUM) {
      if (tokens > 12000) return GROQ_CHAT.LARGE;
      return currentModel;
    }

    // Expert JSON payloads routinely exceed groq 8b TPM; optional env floor skips
    // the doomed first attempt when `GROQ_STRUCTURED_FLOOR_MODEL` is configured.
    const structuredFloor = process.env.GROQ_STRUCTURED_FLOOR_MODEL;
    if (structured && structuredFloor && !currentModel && tokens <= 4800) {
      return structuredFloor;
    }

    if (tokens <= 4800) return GROQ_CHAT.SMALL;
    if (tokens <= 9600) return GROQ_CHAT.MEDIUM;
    if (tokens <= 24000) return GROQ_CHAT.LARGE;
    return null;
  }

  private getLargerGroqModel(currentModel: string): string | null {
    const currentIndex = GROQ_CHAT_HIERARCHY.indexOf(currentModel);
    if (
      currentIndex === -1 ||
      currentIndex === GROQ_CHAT_HIERARCHY.length - 1
    ) {
      return null;
    }
    return GROQ_CHAT_HIERARCHY[currentIndex + 1] ?? null;
  }

  /**
   * Gemini model selection
   *
   * Models:
   * - gemini-2.5-flash: 1M tokens context window (default)
   * - gemini-2.5-pro: 256K tokens context window (for very large/complex)
   */
  private selectGeminiModel(tokens: number): string {
    if (tokens > 200000) return GEMINI_CHAT.PRO;
    return GEMINI_CHAT.FLASH;
  }

  private getLargerGeminiModel(currentModel: string): string | null {
    if (currentModel === GEMINI_CHAT.FLASH) return GEMINI_CHAT.PRO;
    return null;
  }

  private selectOpenRouterModel(tokens: number): string {
    if (tokens <= 6400) return OPENROUTER_CHAT.SMALL;
    return OPENROUTER_CHAT.LARGE;
  }

  private getLargerOpenRouterModel(currentModel: string): string | null {
    if (currentModel === OPENROUTER_CHAT.SMALL) return OPENROUTER_CHAT.LARGE;
    return null;
  }

  private getFallbackOpenRouterModel(currentModel: string): string | null {
    const idx = OPENROUTER_CHAT_FALLBACK_ORDER.indexOf(currentModel);
    if (idx === -1 || idx === OPENROUTER_CHAT_FALLBACK_ORDER.length - 1) {
      return null;
    }
    return OPENROUTER_CHAT_FALLBACK_ORDER[idx + 1] ?? null;
  }
}
