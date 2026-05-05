import { Logger } from '@nestjs/common';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import {
  TaskContext,
  AgentResult,
  ExpertAgent,
} from '../agent.interface';
import {
  ChatMessage,
  ChatParams,
  ChatResponse,
} from '../../llm/types/llm.types';
import {
  BaseAgentConfig,
  AgentExecutionOptions,
  ValidationResult,
  BaseExpertAgentConstructorParams,
} from './base-expert-agent.interface';
import {
  cleanLLMResponse,
  repairJson,
  validateSemantics,
} from '../../validation/llm-output-pipeline';
import { AGENT_OUTPUT_SCHEMAS } from '../../validation/schemas/agent-output.schemas';
import {
  LLMOutputValidationError,
  LLMSchemaValidationError,
} from '../../llm/errors/llm.errors';
import { BACKEND_FLAGS } from '../../../../common/feature-flags';
import { agentValidationMetrics } from '../../validation/agent-validation-metrics';

/**
 * Abstract Base Expert Agent
 * 
 * Provides common execution logic for all expert AI agents:
 * - LLM integration via LLM Adapter Service
 * - Error handling and retries
 * - Response parsing and validation
 * - Markdown report generation
 * - Structured result formatting
 * 
 * Subclasses must implement:
 * - buildSystemPrompt(): Domain-specific system prompt
 * - buildUserPrompt(): Task-specific user prompt
 * - parseResponse(): Parse and validate LLM response
 * - validateResponse(): Validate response structure
 * - generateMarkdownReport(): Generate markdown report
 */
export abstract class BaseExpertAgent implements ExpertAgent {
  // Required ExpertAgent properties
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly capabilities: string[];
  readonly knowledgeSources: string[];
  readonly outputSchema: {
    result_data: Record<string, any>;
    markdown_sections: string[];
  };

  // Dependencies
  protected readonly llmAdapter: LLMAdapterService;
  protected readonly logger: Logger;

  // Configuration
  protected readonly config: Required<BaseAgentConfig>;
  protected readonly DEFAULT_TEMPERATURE = 0.3;
  protected readonly DEFAULT_MAX_TOKENS = 8000;
  protected readonly DEFAULT_MAX_RETRIES = 3;
  protected readonly MAX_PARSE_CORRECTION_ATTEMPTS = 2;

  constructor(
    params: BaseExpertAgentConstructorParams,
    llmAdapter: LLMAdapterService,
  ) {
    this.id = params.id;
    this.name = params.name;
    this.description = params.description;
    this.capabilities = params.capabilities;
    this.knowledgeSources = params.knowledgeSources;
    this.outputSchema = params.outputSchema;

    this.llmAdapter = llmAdapter;
    this.logger = new Logger(`${this.constructor.name}[${this.id}]`);

    this.config = {
      temperature: params.config?.temperature ?? this.DEFAULT_TEMPERATURE,
      maxTokens: params.config?.maxTokens ?? this.DEFAULT_MAX_TOKENS,
      enableRetries: params.config?.enableRetries ?? true,
      maxRetries: params.config?.maxRetries ?? this.DEFAULT_MAX_RETRIES,
    };
  }

  /**
   * Main execution method
   * Orchestrates the complete agent execution flow
   */
  async execute(
    context: TaskContext,
    options?: AgentExecutionOptions,
  ): Promise<AgentResult> {
    const startTime = Date.now();
    this.logger.log(
      `Executing task: ${context.task_name} (${context.task_id})`,
    );

    const maxAttempts = this.MAX_PARSE_CORRECTION_ATTEMPTS + 1;
    let lastParseError: Error | null = null;
    let lastRawContent: string | null = null;

    try {
      const systemPrompt = this.buildSystemPrompt(context);
      const userPrompt = this.buildUserPrompt(context, options);

      const messages: ChatMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        // On retry: append correction prompt so the LLM can fix its output
        if (attempt > 1 && lastRawContent && lastParseError) {
          messages.push({
            role: 'user',
            content: this.buildCorrectionPrompt(lastRawContent, lastParseError),
          });

          this.logger.warn(
            `Parse/validation correction attempt ${attempt}/${maxAttempts} for ${context.task_id}`,
          );
        }

        // Step 10 — propagate research_project_id so the LLM adapter can
        // debit the per-project budget for THIS call.
        const llmResponse = await this.callLLM(messages, {
          researchProjectId: context.research_project_id,
        });

        if (!llmResponse.content || llmResponse.content.trim().length === 0) {
          lastParseError = new Error('Empty response from LLM');
          lastRawContent = '';
          if (attempt < maxAttempts) continue;
          break;
        }

        try {
          // Use the unified validation pipeline: clean → repair → parse → Zod → semantic
          const zodSchema = AGENT_OUTPUT_SCHEMAS[this.id];
          const cleaned = cleanLLMResponse(llmResponse.content);
          const parsedResult = this.parseResponse(
            repairJson(cleaned),
          );

          // ─────────────────────────────────────────────────────────────────
          // Step 9 — flag-gated 3-stage Zod migration.
          //
          // Stage 9a (always-on once schemas tighten): the schema in
          //   `agent-output.schemas.ts` already coerces numeric strings and
          //   tightens primitives. Nothing to do here — the parse below picks
          //   up the new behaviour.
          //
          // Stage 9b (RESILIENCE_V1_ZOD_STAGE_2): run BOTH Zod (.superRefine
          //   semantics from the schemas) and the per-agent validateResponse.
          //   Emit a `zod_vs_validateResponse_disagreement_total` metric so
          //   we can prove disagreement = 0 for 7 days before flipping 9c.
          //
          // Stage 9c (RESILIENCE_V1_ZOD_STAGE_3): Zod is the sole authority.
          //   A failure throws `LLMSchemaValidationError` (subclass of
          //   `LLMOutputValidationError`, retryable=true) so the BullMQ retry
          //   loop gets a fresh sample. validateResponse is skipped.
          //
          // The two-flag layering is mandatory per §11.4: flipping 9c without
          // 9b's burn-in raises agent failure rate on weak LLMs.
          // ─────────────────────────────────────────────────────────────────
          if (zodSchema && !options?.skipValidation) {
            const zodResult = zodSchema.safeParse(parsedResult);

            if (BACKEND_FLAGS.ZOD_STAGE_3) {
              if (!zodResult.success) {
                const issues = zodResult.error.issues
                  .map((i) => `${i.path.join('.')}: ${i.message}`)
                  .join('; ');
                agentValidationMetrics.recordZodFailure(this.id, 'stage_3');
                throw new LLMSchemaValidationError(
                  `Strict Zod validation failed for ${this.id}: ${issues}`,
                  issues,
                  this.id,
                );
              }
            } else {
              if (!zodResult.success) {
                const issues = zodResult.error.issues
                  .map((i) => `${i.path.join('.')}: ${i.message}`)
                  .join('; ');
                agentValidationMetrics.recordZodFailure(this.id, 'warn');
                this.logger.warn(`Zod schema issues (non-blocking): ${issues}`);
              }
            }
          }

          // Existing per-agent validation (structural checks in subclasses).
          // Stage 9c flips Zod into "sole authority" so we skip the legacy
          // per-agent validateResponse to avoid double-failing on the same
          // condition (and to keep the migration trivially revertible).
          if (!options?.skipValidation && !BACKEND_FLAGS.ZOD_STAGE_3) {
            const validation = this.validateResponse(parsedResult);

            // Stage 9b: emit a disagreement metric when Zod and the legacy
            // validator disagree on the same input. Operationally we want
            // this counter at 0 for 7 consecutive days before flipping 9c.
            if (BACKEND_FLAGS.ZOD_STAGE_2 && zodSchema) {
              const zodResult = zodSchema.safeParse(parsedResult);
              if (zodResult.success !== validation.valid) {
                agentValidationMetrics.recordDisagreement(this.id, {
                  zodValid: zodResult.success,
                  legacyValid: validation.valid,
                });
                this.logger.warn(
                  `Zod vs validateResponse disagreement for ${this.id} (zodValid=${zodResult.success}, legacyValid=${validation.valid})`,
                );
              }
            }

            if (!validation.valid && validation.errors?.length) {
              throw new Error(
                `Response validation failed: ${validation.errors.join('; ')}`,
              );
            }
            if (validation.warnings?.length) {
              this.logger.warn(`Validation warnings: ${validation.warnings.join(', ')}`);
            }
          }

          // Semantic validation — catches prompt echo, placeholders, suspiciously short output
          if (!options?.skipValidation) {
            const semantics = validateSemantics(parsedResult, context.task_name);
            if (!semantics.valid) {
              throw new Error(
                `Semantic validation failed: ${semantics.errors.join('; ')}`,
              );
            }
            if (semantics.warnings.length > 0) {
              this.logger.warn(`Semantic warnings: ${semantics.warnings.join('; ')}`);
            }
          }

          const markdownReport = options?.skipMarkdownGeneration
            ? this.getDefaultMarkdownReport(context, parsedResult)
            : this.generateMarkdownReport(parsedResult, context);

          const executionTime = Date.now() - startTime;
          this.logger.log(
            `Task completed in ${executionTime}ms (attempt ${attempt}): ${context.task_name}`,
          );

          return {
            result_data: parsedResult,
            markdown_report: markdownReport,
          };
        } catch (parseError) {
          lastParseError = parseError instanceof Error
            ? parseError
            : new Error(String(parseError));
          lastRawContent = llmResponse.content;

          if (attempt < maxAttempts) {
            this.logger.warn(
              `JSON parse/validation failed (attempt ${attempt}/${maxAttempts}): ${lastParseError.message}`,
            );
            continue;
          }
        }
      }

      // All parse correction attempts exhausted — throw a retryable error so
      // BullMQ will retry the task on a fresh attempt (different model sampling / provider).
      throw new LLMOutputValidationError(
        `JSON parse/validation failed after ${maxAttempts} attempts: ${lastParseError?.message}`,
        maxAttempts,
      );
    } catch (error) {
      const executionTime = Date.now() - startTime;
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Task execution failed after ${executionTime}ms: ${errorMessage}`,
        error instanceof Error ? error.stack : undefined,
      );

      throw this.handleError(error, context);
    }
  }

  /**
   * Build system prompt
   * Must be implemented by subclasses with domain-specific instructions
   */
  protected abstract buildSystemPrompt(context: TaskContext): string;

  /**
   * Build user prompt
   * Must be implemented by subclasses with task-specific context
   */
  protected abstract buildUserPrompt(
    context: TaskContext,
    options?: AgentExecutionOptions,
  ): string;

  /**
   * Parse LLM response
   * Must be implemented by subclasses to parse domain-specific responses
   */
  protected abstract parseResponse(content: string): Record<string, any>;

  /**
   * Validate response structure
   * Must be implemented by subclasses to validate domain-specific structure
   */
  protected abstract validateResponse(
    result: Record<string, any>,
  ): ValidationResult;

  /**
   * Generate markdown report
   * Must be implemented by subclasses for domain-specific formatting
   */
  protected abstract generateMarkdownReport(
    result: Record<string, any>,
    context: TaskContext,
  ): string;

  /**
   * Call LLM with error handling
   * Wraps LLM Adapter Service calls with logging and error handling
   *
   * Step 10 — `researchProjectId` (when supplied via the wrapping
   * `executeWithProjectContext` path) is propagated as `research_project_id`
   * on `ChatParams` so the adapter can debit `ProjectBudgetService`.
   */
  protected async callLLM(
    messages: ChatMessage[],
    options?: Partial<ChatParams> & { researchProjectId?: string },
  ): Promise<ChatResponse> {
    this.logger.debug(`Calling LLM with ${messages.length} messages`);

    try {
      const { researchProjectId, ...rest } = options ?? {};
      const params: ChatParams = {
        messages,
        temperature: rest.temperature ?? this.config.temperature,
        max_tokens: rest.max_tokens ?? this.config.maxTokens,
        response_format: rest.response_format ?? { type: 'json_object' },
        ...rest,
        ...(researchProjectId ? { research_project_id: researchProjectId } : {}),
      };

      const response = await this.llmAdapter.chat(params);

      this.logger.debug(
        `LLM response received: ${response.usage.total_tokens} tokens (${response.provider}/${response.model})`,
      );

      return response;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.logger.error(`LLM call failed: ${errorMessage}`);
      throw error;
    }
  }

  /**
   * Build a correction prompt that includes the raw LLM output and the parse error,
   * giving the LLM a chance to self-correct without a full re-prompt.
   */
  protected buildCorrectionPrompt(rawOutput: string, error: Error): string {
    const truncated = rawOutput.length > 2000
      ? rawOutput.substring(0, 2000) + '... [truncated]'
      : rawOutput;

    return [
      'Your previous response could not be parsed as valid JSON.',
      `Error: ${error.message}`,
      '',
      'Your previous response (may be truncated):',
      '```',
      truncated,
      '```',
      '',
      'Please return ONLY a valid JSON object matching the required schema.',
      'Do not include markdown code fences, explanatory text, or anything outside the JSON object.',
    ].join('\n');
  }

  /**
   * Handle errors during execution
   * Provides error recovery strategies and formatting
   */
  protected handleError(error: unknown, context: TaskContext): Error {
    if (error instanceof Error) {
      return new Error(
        `Agent ${this.id} execution failed for task ${context.task_id}: ${error.message}`,
      );
    }
    return new Error(
      `Agent ${this.id} execution failed for task ${context.task_id}: ${String(error)}`,
    );
  }

  /**
   * Get default markdown report
   * Fallback when markdown generation is skipped
   */
  protected getDefaultMarkdownReport(
    context: TaskContext,
    result: Record<string, any>,
  ): string {
    return `# ${context.task_name}

## Analysis Results

${JSON.stringify(result, null, 2)}

## Generated by ${this.name}

This report was generated automatically by the ${this.name} agent.
`;
  }

  /**
   * Clean JSON response
   * Removes markdown code blocks and validates JSON structure
   */
  protected cleanJsonResponse(content: string): string {
    let cleaned = content.trim();

    // Remove markdown code blocks
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, '');
    cleaned = cleaned.replace(/\n?```\s*$/i, '');

    // Try to extract JSON from code blocks if still present
    const jsonMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (jsonMatch && jsonMatch[1]) {
      cleaned = jsonMatch[1].trim();
    }

    return cleaned.trim();
  }

  /**
   * Validate and fix JSON structure
   * Attempts to fix common JSON issues (unclosed brackets, trailing commas)
   */
  protected validateAndFixJson(content: string): string {
    let fixed = content.trim();

    // Count braces and brackets (ignoring those inside strings)
    let openBraces = 0;
    let closeBraces = 0;
    let openBrackets = 0;
    let closeBrackets = 0;
    let insideString = false;
    let escapeNext = false;

    for (let i = 0; i < fixed.length; i++) {
      const char = fixed[i];

      if (escapeNext) {
        escapeNext = false;
        continue;
      }

      if (char === '\\') {
        escapeNext = true;
        continue;
      }

      if (char === '"') {
        insideString = !insideString;
        continue;
      }

      if (!insideString) {
        if (char === '{') openBraces++;
        else if (char === '}') closeBraces++;
        else if (char === '[') openBrackets++;
        else if (char === ']') closeBrackets++;
      }
    }

    // Fix unclosed structures
    if (openBraces > closeBraces) {
      this.logger.warn(
        `Fixing unclosed braces: ${openBraces - closeBraces} missing`,
      );
      fixed = fixed.replace(/,\s*$/, '');
      fixed += '}'.repeat(openBraces - closeBraces);
    }

    if (openBrackets > closeBrackets) {
      this.logger.warn(
        `Fixing unclosed brackets: ${openBrackets - closeBrackets} missing`,
      );
      fixed = fixed.replace(/,\s*$/, '');
      fixed += ']'.repeat(openBrackets - closeBrackets);
    }

    return fixed;
  }
}

