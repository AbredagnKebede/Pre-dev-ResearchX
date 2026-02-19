/**
 * Central registry of LLM model IDs used across providers.
 * All IDs are verified against current provider docs to be reachable.
 * Update this file when provider model names change.
 */

/** Google (Gemini) chat models */
export const GEMINI_CHAT = {
  FLASH: 'gemini-2.5-flash',
  PRO: 'gemini-2.5-pro',
} as const;

/** Google (Gemini) embedding model */
export const GEMINI_EMBED = 'gemini-embedding-001';

/** Groq chat models (TPM limits: 6K, 12K, 30K) */
export const GROQ_CHAT = {
  SMALL: 'llama-3.1-8b-instant',
  MEDIUM: 'llama-3.3-70b-versatile',
  LARGE: 'meta-llama/llama-4-scout-17b-16e-instruct',
} as const;

/** OpenRouter chat models (free tier) */
export const OPENROUTER_CHAT = {
  SMALL: 'meta-llama/llama-3.2-3b-instruct:free',
  LARGE: 'google/gemini-2.0-flash-exp:free',
} as const;

/** OpenRouter embedding model */
export const OPENROUTER_EMBED = 'openai/text-embedding-3-small';

/** Ordered list for OpenRouter 404 fallback (try first, then next) */
export const OPENROUTER_CHAT_FALLBACK_ORDER: readonly string[] = [
  OPENROUTER_CHAT.LARGE,
  OPENROUTER_CHAT.SMALL,
];

/** Groq model order (smallest to largest for 413 upgrade path) */
export const GROQ_CHAT_HIERARCHY: readonly string[] = [
  GROQ_CHAT.SMALL,
  GROQ_CHAT.MEDIUM,
  GROQ_CHAT.LARGE,
];
