/**
 * Base Expert Agent Interfaces
 * Defines contracts for the expert agent framework
 */

import { TaskContext } from '../agent.interface';

/**
 * Configuration for agent execution
 */
export interface BaseAgentConfig {
  temperature?: number;
  maxTokens?: number;
  enableRetries?: boolean;
  maxRetries?: number;
}

/**
 * Options for task execution
 */
export interface AgentExecutionOptions {
  skipValidation?: boolean;
  skipMarkdownGeneration?: boolean;
  customPromptContext?: Record<string, any>;
  qualityRepair?: {
    enabled?: boolean;
    maxAttempts?: number;
    threshold?: number;
    targetWordRange?: [number, number];
    minSources?: number;
  };
}

/**
 * Context for building prompts
 */
export interface PromptContext extends TaskContext {
  additionalContext?: Record<string, any>;
}

/**
 * Result of response validation
 */
export interface ValidationResult {
  valid: boolean;
  errors?: string[];
  warnings?: string[];
}

/**
 * Base class constructor parameters
 */
export interface BaseExpertAgentConstructorParams {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  knowledgeSources: string[];
  outputSchema: {
    result_data: Record<string, any>;
    markdown_sections: string[];
  };
  config?: BaseAgentConfig;
}

