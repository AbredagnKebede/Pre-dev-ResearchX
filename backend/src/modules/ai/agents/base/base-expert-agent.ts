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

    try {
      // Build prompts
      const systemPrompt = this.buildSystemPrompt(context);
      const userPrompt = this.buildUserPrompt(context, options);

      // Call LLM
      const messages: ChatMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      const llmResponse = await this.callLLM(messages);

      // Parse response
      const parsedResult = this.parseResponse(llmResponse.content);

      // Validate response
      if (!options?.skipValidation) {
        const validation = this.validateResponse(parsedResult);
        if (!validation.valid) {
          this.logger.warn(
            `Response validation failed: ${validation.errors?.join(', ')}`,
          );
          if (validation.errors && validation.errors.length > 0) {
            throw new Error(
              `Response validation failed: ${validation.errors.join(', ')}`,
            );
          }
        }
        if (validation.warnings && validation.warnings.length > 0) {
          this.logger.warn(`Validation warnings: ${validation.warnings.join(', ')}`);
        }
      }

      // Generate markdown report
      const markdownReport = options?.skipMarkdownGeneration
        ? this.getDefaultMarkdownReport(context, parsedResult)
        : this.generateMarkdownReport(parsedResult, context);

      const executionTime = Date.now() - startTime;
      this.logger.log(
        `Task completed in ${executionTime}ms: ${context.task_name}`,
      );

      return {
        result_data: parsedResult,
        markdown_report: markdownReport,
      };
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
   */
  protected async callLLM(
    messages: ChatMessage[],
    options?: Partial<ChatParams>,
  ): Promise<ChatResponse> {
    this.logger.debug(`Calling LLM with ${messages.length} messages`);

    try {
      const params: ChatParams = {
        messages,
        temperature: options?.temperature ?? this.config.temperature,
        max_tokens: options?.max_tokens ?? this.config.maxTokens,
        response_format: options?.response_format ?? { type: 'json_object' },
        ...options,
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

