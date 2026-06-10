import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { ChatMessage } from '../../llm/types/llm.types';
import { parseJsonResponse } from '../utils/json-parser.util';
import { INTEGRATION_AI_CONFIG } from '../config/integration-ai.config';
import {
  ResearchProjectData,
  TaskData,
  BenchmarkScoresResponse,
  BenchmarkScoreReasoning,
  SynthesisInputMetadata,
} from '../types/integration-ai.types';
import {
  BENCHMARK_SCORES_SYSTEM_PROMPT,
  buildBenchmarkScoresUserPrompt,
} from '../prompts/integration-ai-prompts';
import { fitTasksToSynthesisBudget } from '../utils/synthesis-input-compaction';
import {
  callWithTransientLlmRetry,
  getSynthesisLlmRetryConfig,
  isTransientLlmCapacityFailure,
} from '../utils/synthesis-llm-retry.util';

export function buildBenchmarkScoreData(
  benchmarkScores: BenchmarkScoresResponse
) {
  return {
    marketViability: benchmarkScores.scores.market_viability,
    implementationDifficulty: benchmarkScores.scores.implementation_difficulty,
    competitiveAdvantage: benchmarkScores.scores.competitive_advantage,
    financialFeasibility: benchmarkScores.scores.financial_feasibility,
    overallSuccessProbability:
      benchmarkScores.scores.overall_success_probability,
    reasoning: JSON.parse(JSON.stringify(benchmarkScores.reasoning)),
  };
}

/**
 * Service responsible for calculating and storing benchmark scores
 * Separates benchmark score logic from main synthesis orchestration
 */
@Injectable()
export class BenchmarkScoreService {
  private readonly logger = new Logger(BenchmarkScoreService.name);
  private readonly BENCHMARK_MAX_INPUT_TOKENS = parseInt(
    process.env.BENCHMARK_MAX_INPUT_TOKENS ||
      process.env.SYNTHESIS_MAX_INPUT_TOKENS ||
      '24000',
    10
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly llmAdapter: LLMAdapterService
  ) {}

  /**
   * Calculate benchmark scores with detailed reasoning
   * Includes retry logic for malformed JSON responses
   */
  async calculateBenchmarkScores(
    projectData: ResearchProjectData,
    tasksData: TaskData[]
  ): Promise<BenchmarkScoresResponse> {
    this.logger.log('Calculating benchmark scores');

    const systemPrompt = BENCHMARK_SCORES_SYSTEM_PROMPT;
    const { tasks: fittedTasks, metadata: inputMetadata } =
      fitTasksToSynthesisBudget(tasksData, this.BENCHMARK_MAX_INPUT_TOKENS);
    if (inputMetadata.input_truncated) {
      this.logger.warn(
        `Benchmark input compacted from ${inputMetadata.input_token_estimate} tokens to budget ${inputMetadata.token_budget}`
      );
    }
    const userPrompt = buildBenchmarkScoresUserPrompt(projectData, fittedTasks);

    let lastError: Error | null = null;
    let lastRawContent: string | null = null;

    // Retry logic for JSON parsing failures
    for (
      let attempt = 1;
      attempt <= INTEGRATION_AI_CONFIG.MAX_JSON_PARSE_RETRIES;
      attempt++
    ) {
      try {
        const messages = this.buildBenchmarkScoreMessages(
          systemPrompt,
          userPrompt,
          attempt,
          lastRawContent,
          lastError
        );

        const response = await callWithTransientLlmRetry({
          operation: () =>
            this.llmAdapter.chat({
              messages,
              temperature: INTEGRATION_AI_CONFIG.DEFAULT_TEMPERATURE,
              max_tokens: INTEGRATION_AI_CONFIG.BENCHMARK_MAX_TOKENS,
              response_format: { type: 'json_object' },
              research_project_id: projectData.id,
            }),
          config: getSynthesisLlmRetryConfig(),
          component: 'benchmark_scores',
          onRetry: ({ attempt, delayMs, error }) => {
            const errorName =
              error instanceof Error ? error.name : 'UnknownError';
            const retryConfig = getSynthesisLlmRetryConfig();
            this.logger.warn(
              `Retrying benchmark_scores after transient LLM capacity failure (attempt ${attempt}/${retryConfig.maxRetries}, delay ${delayMs}ms): ${errorName}`
            );
          },
        });

        try {
          const scores = this.parseBenchmarkScoresResponse(
            response.content,
            attempt
          );
          this.validateBenchmarkScores(scores);
          return {
            ...scores,
            metadata: {
              source: 'llm',
              input: inputMetadata,
            },
          };
        } catch (parseError) {
          lastError =
            parseError instanceof Error
              ? parseError
              : new Error(String(parseError));
          lastRawContent = response.content;

          if (attempt < INTEGRATION_AI_CONFIG.MAX_JSON_PARSE_RETRIES) {
            const delayMs =
              INTEGRATION_AI_CONFIG.JSON_REPAIR_BASE_DELAY_MS * attempt;
            this.logger.warn(
              `JSON parse attempt ${attempt} failed, retrying in ${delayMs}ms: ${lastError.message}`
            );
            await this.delay(delayMs);
            continue;
          } else {
            this.logger.error(
              `All ${INTEGRATION_AI_CONFIG.MAX_JSON_PARSE_RETRIES} JSON parse attempts failed. Last error: ${lastError.message}`
            );
            throw lastError;
          }
        }
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        if (isTransientLlmCapacityFailure(error)) {
          this.logger.warn(
            `Recoverable LLM failure during benchmark scoring (${errorMessage}), using fallback benchmark scores`
          );
          return this.getFallbackBenchmarkScores(errorMessage, inputMetadata);
        }

        if (
          error instanceof Error &&
          error.message.includes('Invalid benchmark scores response')
        ) {
          // This is a parse error, will be handled by retry logic above
          lastError = error;
          if (attempt < INTEGRATION_AI_CONFIG.MAX_JSON_PARSE_RETRIES) {
            const delayMs =
              INTEGRATION_AI_CONFIG.JSON_REPAIR_BASE_DELAY_MS * attempt;
            await this.delay(delayMs);
            continue;
          }
        }

        // For other non-parse errors, throw immediately
        this.logger.error(
          `Benchmark score calculation failed: ${errorMessage}`
        );
        throw new Error(
          `Failed to calculate benchmark scores: ${errorMessage}`
        );
      }
    }

    // If we get here, all retries failed - return fallback scores
    this.logger.warn('All retries failed, returning fallback benchmark scores');
    return this.getFallbackBenchmarkScores(
      lastError?.message ?? 'Benchmark scoring retries were exhausted.',
      inputMetadata
    );
  }

  /**
   * Store benchmark scores in database
   */
  async storeBenchmarkScores(
    researchProjectId: string,
    reportVersionId: string,
    benchmarkScores: BenchmarkScoresResponse
  ): Promise<void> {
    this.logger.log('Storing benchmark scores');

    const scoreData = buildBenchmarkScoreData(benchmarkScores);

    try {
      // Upsert by report version so refinements preserve historical scores
      // while retries for the same version remain idempotent.
      await this.prisma.benchmarkScore.upsert({
        where: { reportVersionId },
        create: { researchProjectId, reportVersionId, ...scoreData },
        update: scoreData,
      });

      this.logger.log('Benchmark scores stored successfully');
    } catch (error) {
      this.logger.error(
        `Failed to store benchmark scores: ${error instanceof Error ? error.message : String(error)}`
      );
      throw error;
    }
  }

  async getLatestBenchmarkScore(researchProjectId: string) {
    return this.prisma.benchmarkScore.findFirst({
      where: { researchProjectId },
      orderBy: [
        { reportVersion: { versionNumber: 'desc' } },
        { createdAt: 'desc' },
      ],
    });
  }

  /**
   * Parse benchmark scores response from LLM
   */
  private parseBenchmarkScoresResponse(
    content: string,
    attempt: number = 1
  ): BenchmarkScoresResponse {
    try {
      const parsed = parseJsonResponse<BenchmarkScoresResponse>(
        content,
        this.logger
      );

      if (!parsed.scores || !parsed.reasoning) {
        throw new Error('Invalid benchmark scores response structure');
      }

      // Validate structure integrity after parsing
      const validated = this.validateAndNormalizeBenchmarkScores(parsed);
      return validated;
    } catch (error) {
      // Log detailed error information for debugging
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      const contentPreview = content.substring(0, 500);
      const contentLength = content.length;

      this.logger.error(
        `Failed to parse benchmark scores (attempt ${attempt}): ${errorMessage}. Content length: ${contentLength}, Preview: ${contentPreview}...`
      );

      throw new Error(`Invalid benchmark scores response: ${errorMessage}`);
    }
  }

  /**
   * Validate benchmark scores are within valid range
   */
  private validateBenchmarkScores(scores: BenchmarkScoresResponse): void {
    const scoreValues = [
      scores.scores.market_viability,
      scores.scores.implementation_difficulty,
      scores.scores.competitive_advantage,
      scores.scores.financial_feasibility,
      scores.scores.overall_success_probability,
    ];

    for (const score of scoreValues) {
      if (
        typeof score !== 'number' ||
        score < INTEGRATION_AI_CONFIG.MIN_BENCHMARK_SCORE ||
        score > INTEGRATION_AI_CONFIG.MAX_BENCHMARK_SCORE
      ) {
        throw new Error(
          `Invalid benchmark score: ${score}. Must be between ${INTEGRATION_AI_CONFIG.MIN_BENCHMARK_SCORE} and ${INTEGRATION_AI_CONFIG.MAX_BENCHMARK_SCORE}.`
        );
      }
    }
  }

  /**
   * Validate and normalize benchmark scores structure
   * Ensures all required fields exist and are properly typed after JSON repair
   */
  private validateAndNormalizeBenchmarkScores(
    scores: Partial<BenchmarkScoresResponse>
  ): BenchmarkScoresResponse {
    const requiredDimensions = [
      'market_viability',
      'implementation_difficulty',
      'competitive_advantage',
      'financial_feasibility',
      'overall_success_probability',
    ] as const;

    // Ensure scores object exists
    const normalizedScores: BenchmarkScoresResponse['scores'] = {
      market_viability: INTEGRATION_AI_CONFIG.DEFAULT_BENCHMARK_SCORE,
      implementation_difficulty: INTEGRATION_AI_CONFIG.DEFAULT_BENCHMARK_SCORE,
      competitive_advantage: INTEGRATION_AI_CONFIG.DEFAULT_BENCHMARK_SCORE,
      financial_feasibility: INTEGRATION_AI_CONFIG.DEFAULT_BENCHMARK_SCORE,
      overall_success_probability:
        INTEGRATION_AI_CONFIG.DEFAULT_BENCHMARK_SCORE,
    };

    // Normalize scores
    if (scores.scores) {
      for (const dimension of requiredDimensions) {
        const score = scores.scores[dimension];
        if (
          typeof score === 'number' &&
          score >= INTEGRATION_AI_CONFIG.MIN_BENCHMARK_SCORE &&
          score <= INTEGRATION_AI_CONFIG.MAX_BENCHMARK_SCORE
        ) {
          normalizedScores[dimension] = score;
        }
      }
    }

    // Normalize reasoning
    const normalizedReasoning: BenchmarkScoresResponse['reasoning'] = {
      market_viability: this.normalizeReasoningEntry(
        scores.reasoning?.market_viability
      ),
      implementation_difficulty: this.normalizeReasoningEntry(
        scores.reasoning?.implementation_difficulty
      ),
      competitive_advantage: this.normalizeReasoningEntry(
        scores.reasoning?.competitive_advantage
      ),
      financial_feasibility: this.normalizeReasoningEntry(
        scores.reasoning?.financial_feasibility
      ),
      overall_success_probability: this.normalizeReasoningEntry(
        scores.reasoning?.overall_success_probability
      ),
    };

    return {
      scores: normalizedScores,
      reasoning: normalizedReasoning,
    };
  }

  /**
   * Normalize a single reasoning entry, ensuring all required fields exist
   */
  private normalizeReasoningEntry(entry: unknown): BenchmarkScoreReasoning {
    if (!entry || typeof entry !== 'object') {
      return {
        score: INTEGRATION_AI_CONFIG.DEFAULT_BENCHMARK_SCORE,
        factors: ['Reasoning data unavailable'],
        evidence: ['Data structure was incomplete'],
        concerns: ['Unable to parse complete reasoning'],
      };
    }

    const entryObj = entry as Record<string, unknown>;

    return {
      score:
        typeof entryObj.score === 'number' &&
        entryObj.score >= INTEGRATION_AI_CONFIG.MIN_BENCHMARK_SCORE &&
        entryObj.score <= INTEGRATION_AI_CONFIG.MAX_BENCHMARK_SCORE
          ? entryObj.score
          : INTEGRATION_AI_CONFIG.DEFAULT_BENCHMARK_SCORE,
      factors: Array.isArray(entryObj.factors)
        ? entryObj.factors.filter((f: unknown) => typeof f === 'string')
        : [],
      evidence: Array.isArray(entryObj.evidence)
        ? entryObj.evidence.filter((e: unknown) => typeof e === 'string')
        : [],
      concerns: Array.isArray(entryObj.concerns)
        ? entryObj.concerns.filter((c: unknown) => typeof c === 'string')
        : [],
    };
  }

  /**
   * Build LLM chat messages for benchmark scoring.
   *
   * On the first attempt we send the base system + user prompts only.
   * On subsequent attempts after a JSON parse failure, we append an explicit
   * correction instruction that:
   * - Explains that the previous response was invalid JSON.
   * - Reiterates the required JSON-only contract and schema shape.
   * - Optionally includes a truncated preview of the invalid payload so the
   *   model can correct structural issues rather than inventing new content.
   */
  private buildBenchmarkScoreMessages(
    systemPrompt: string,
    userPrompt: string,
    attempt: number,
    lastRawContent: string | null,
    lastError: Error | null
  ): ChatMessage[] {
    const baseMessages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    if (attempt === 1 || !lastRawContent || !lastError) {
      return baseMessages;
    }

    const maxPreviewLength = 1000;
    const truncatedContent =
      lastRawContent.length > maxPreviewLength
        ? `${lastRawContent.slice(0, maxPreviewLength)}...`
        : lastRawContent;

    const correctionInstruction = [
      'The previous response you generated for benchmark scores was not valid JSON and could not be parsed.',
      'Regenerate the benchmark scores as a single, strictly valid JSON object with this exact top-level structure:',
      '',
      '{',
      '  "scores": {',
      '    "market_viability": number,',
      '    "implementation_difficulty": number,',
      '    "competitive_advantage": number,',
      '    "financial_feasibility": number,',
      '    "overall_success_probability": number',
      '  },',
      '  "reasoning": {',
      '    "market_viability": { "score": number, "factors": string[], "evidence": string[], "concerns": string[] },',
      '    "implementation_difficulty": { "score": number, "factors": string[], "evidence": string[], "concerns": string[] },',
      '    "competitive_advantage": { "score": number, "factors": string[], "evidence": string[], "concerns": string[] },',
      '    "financial_feasibility": { "score": number, "factors": string[], "evidence": string[], "concerns": string[] },',
      '    "overall_success_probability": { "score": number, "factors": string[], "evidence": string[], "concerns": string[] }',
      '  }',
      '}',
      '',
      'Important output rules:',
      '- Respond with JSON only.',
      '- Do not include markdown, code fences, comments, or ellipsis ("...").',
      '- Do not include any natural-language explanation outside of the JSON object.',
      '',
      'Here is your previous invalid JSON response for reference (truncated):',
      truncatedContent,
    ].join('\n');

    return [...baseMessages, { role: 'user', content: correctionInstruction }];
  }

  /**
   * Get fallback benchmark scores when all parsing attempts fail
   */
  private getFallbackBenchmarkScores(
    degradedReason: string = 'Benchmark scores fell back after parsing failures.',
    inputMetadata?: SynthesisInputMetadata
  ): BenchmarkScoresResponse {
    this.logger.warn('Using fallback benchmark scores due to parsing failures');

    const fallbackScore = INTEGRATION_AI_CONFIG.DEFAULT_BENCHMARK_SCORE;
    const fallbackReasoning: BenchmarkScoreReasoning = {
      score: fallbackScore,
      factors: ['Unable to parse LLM response'],
      evidence: ['JSON parsing failed after multiple retry attempts'],
      concerns: [
        'Scores are fallback values and may not reflect actual analysis',
      ],
    };

    return {
      scores: {
        market_viability: fallbackScore,
        implementation_difficulty: fallbackScore,
        competitive_advantage: fallbackScore,
        financial_feasibility: fallbackScore,
        overall_success_probability: fallbackScore,
      },
      reasoning: {
        market_viability: fallbackReasoning,
        implementation_difficulty: fallbackReasoning,
        competitive_advantage: fallbackReasoning,
        financial_feasibility: fallbackReasoning,
        overall_success_probability: fallbackReasoning,
      },
      metadata: {
        source: 'fallback',
        degraded_reason: degradedReason,
        ...(inputMetadata ? { input: inputMetadata } : {}),
      },
    };
  }

  /**
   * Delay helper for retry logic
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
