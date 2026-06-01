import { ChatMessage } from '../types/llm.types';

/**
 * Conservative token estimation that overestimates to avoid 413 errors.
 *
 * Estimation formula:
 * - ~3 characters per token (actual is ~4, providing ~25% safety margin)
 * - ~10 tokens overhead per message for formatting
 * - 5% buffer on the computed base
 */
export class TokenEstimator {
  static estimateTokens(messages: ChatMessage[]): number {
    if (!messages || messages.length === 0) {
      return 0;
    }

    let totalChars = 0;
    for (const msg of messages) {
      if (msg.content) {
        totalChars += msg.content.length;
      }
    }

    // Conservative estimation: 3 characters per token (actual is ~4)
    // This provides ~25% safety margin
    const baseTokens = Math.ceil(totalChars / 3);

    // Each message adds ~10 tokens for role, formatting, etc.
    const messageOverhead = messages.length * 10;

    const safetyBuffer = Math.ceil(baseTokens * 0.05);

    return baseTokens + messageOverhead + safetyBuffer;
  }

  static estimateTokensFromString(text: string): number {
    if (!text) return 0;
    return Math.ceil(text.length / 3);
  }
}
