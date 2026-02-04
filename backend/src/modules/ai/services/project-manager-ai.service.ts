import { Injectable, Logger } from '@nestjs/common';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { ChatMessage } from '../llm/types/llm.types';
import { AgentRegistry } from '../agents/agent.registry';
import {
  IdeaInput,
  TaskDecompositionResponse,
  TaskOutput,
} from './types/project-manager-ai.types';
import { PROJECT_MANAGER_AI_CONFIG } from './config/project-manager-ai.config';
import {
  buildSystemPrompt,
  buildUserPrompt,
} from './prompts/project-manager-ai-prompts';
import { parseJsonResponse } from './utils/json-parser.util';
import {
  validateTaskDecompositionResponse,
  validateAndNormalizeTasks,
  validateDependencies,
} from './utils/task-validator.util';

@Injectable()
export class ProjectManagerAIService {
  private readonly logger = new Logger(ProjectManagerAIService.name);

  constructor(
    private readonly llmAdapter: LLMAdapterService,
    private readonly agentRegistry: AgentRegistry,
  ) {}

  /**
   * Analyze idea and decompose into specialized research tasks
   * @param idea Idea submission data
   * @returns Array of tasks to be executed
   */
  async decomposeIntoTasks(idea: IdeaInput): Promise<TaskOutput[]> {
    this.logger.log(`Analyzing idea: "${idea.title}"`);

    try {
      const response = await this.callLLMForDecomposition(idea);
      const tasks = this.processLLMResponse(response, idea);

      this.logger.log(
        `Successfully decomposed idea into ${tasks.length} tasks`,
      );

      return tasks;
    } catch (error) {
      this.logger.error(
        `Failed to decompose idea: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );

      return this.getFallbackTasks(idea);
    }
  }

  private async callLLMForDecomposition(
    idea: IdeaInput,
  ): Promise<TaskDecompositionResponse> {
    // Keep the backup agent out of decomposition choices; it is intended as a safety net,
    // not a default assignment target when specialized agents exist.
    const agents = this.agentRegistry
      .getAllMetadata()
      .filter((agent) => agent.id !== 'backup_agent');
    const systemPrompt = buildSystemPrompt(agents);
    const userPrompt = buildUserPrompt(idea);

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    this.logger.debug('Calling LLM for task decomposition');

    const response = await this.llmAdapter.chat({
      messages,
      temperature: PROJECT_MANAGER_AI_CONFIG.DEFAULT_TEMPERATURE,
      max_tokens: PROJECT_MANAGER_AI_CONFIG.DEFAULT_MAX_TOKENS,
      response_format: { type: 'json_object' },
    });

    return this.parseAndValidateResponse(response.content);
  }


  private parseAndValidateResponse(
    content: string,
  ): TaskDecompositionResponse {
    const parsed = parseJsonResponse<TaskDecompositionResponse>(
      content,
      this.logger,
    );

    const validationConfig = {
      minTasks: PROJECT_MANAGER_AI_CONFIG.MIN_TASKS,
      maxTasks: PROJECT_MANAGER_AI_CONFIG.MAX_TASKS,
      defaultAgent: 'backup_agent',
    };

    validateTaskDecompositionResponse(parsed, validationConfig, this.logger);

    validateAndNormalizeTasks(
      parsed.tasks,
      (agentId) => this.agentRegistry.validateAgent(agentId),
      validationConfig,
      this.logger,
    );

    if (parsed.dependencies) {
      validateDependencies(parsed.dependencies, parsed.tasks, this.logger);
    }

    return parsed;
  }

  private processLLMResponse(
    response: TaskDecompositionResponse,
    _idea: IdeaInput,
  ): TaskOutput[] {
    const tasks: TaskOutput[] = [];

    for (let i = 0; i < response.tasks.length; i++) {
      const task = response.tasks[i];
      if (!task) {
        continue;
      }

      const taskId = `${PROJECT_MANAGER_AI_CONFIG.TASK_ID_PREFIX}${String(i + 1).padStart(3, '0')}`;

      tasks.push({
        task_id: taskId,
        task_name: task.task_name,
        assigned_agent: task.assigned_agent,
      });

      if (task.metadata) {
        this.logger.debug(
          `Task ${taskId}: ${task.task_name} - ${task.metadata.estimated_time_minutes}min, ${task.metadata.complexity} complexity`,
        );
      }
    }

    if (response.dependencies) {
      this.logger.debug(
        `Dependency graph: ${response.dependencies.length} dependency relationships`,
      );
    }

    if (response.estimated_total_time_minutes) {
      this.logger.debug(
        `Total estimated time: ${response.estimated_total_time_minutes} minutes`,
      );
    }

    return tasks;
  }

  private getFallbackTasks(_idea: IdeaInput): TaskOutput[] {
    this.logger.warn('Using fallback task list due to LLM failure');
    return [...PROJECT_MANAGER_AI_CONFIG.FALLBACK_TASKS];
  }
}

