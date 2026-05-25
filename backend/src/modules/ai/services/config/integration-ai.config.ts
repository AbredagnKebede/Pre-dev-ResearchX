/**
 * Integration AI Service Configuration
 *
 * Centralized configuration constants for the Integration AI Service.
 * This improves maintainability and makes it easy to adjust behavior.
 */

export const INTEGRATION_AI_CONFIG = {
  // LLM configuration
  DEFAULT_TEMPERATURE: 0.3,
  DEFAULT_MAX_TOKENS: 8000,
  BENCHMARK_MAX_TOKENS: 4000,

  // Retry configuration
  MAX_JSON_PARSE_RETRIES: 3,
  JSON_REPAIR_BASE_DELAY_MS: 1000,
  SYNTHESIS_LLM_MAX_RETRIES: 3,
  SYNTHESIS_LLM_RETRY_BASE_DELAY_MS: 15_000,
  SYNTHESIS_LLM_RETRY_MAX_DELAY_MS: 60_000,

  // Timeout configuration
  NEXT_STEPS_TIMEOUT_MS: 60000, // 60 seconds for next steps generation

  // Benchmark score validation
  MIN_BENCHMARK_SCORE: 1,
  MAX_BENCHMARK_SCORE: 10,
  DEFAULT_BENCHMARK_SCORE: 5,
} as const;
