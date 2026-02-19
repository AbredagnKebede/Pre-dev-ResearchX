import { ChatMessage } from '../types/llm.types';

/**
 * Token Estimator Utility
 * 
 * Estimates token count from messages before making API calls.
 * Uses conservative estimation to provide safety margin and avoid 413 errors.
 * 
 * Estimation formula:
 * - ~3 characters per token (actual is ~4, but we want safety margin)
 * - ~10 tokens overhead per message for formatting
 * - Conservative approach: slightly overestimate to avoid hitting limits
 */
export class TokenEstimator {
  /**
   * Estimate token count from chat messages
   * 
   * @param messages Array of chat messages
   * @returns Estimated token count (conservative estimate)
   */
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

    // Add overhead for message formatting
    // Each message adds ~10 tokens for role, formatting, etc.
    const messageOverhead = messages.length * 10;

    // Add small buffer for safety (5% of base)
    const safetyBuffer = Math.ceil(baseTokens * 0.05);

    return baseTokens + messageOverhead + safetyBuffer;
  }

  /**
   * Estimate tokens from a single string
   * Useful for quick estimates
   */
  static estimateTokensFromString(text: string): number {
    if (!text) return 0;
    return Math.ceil(text.length / 3);
  }
}
