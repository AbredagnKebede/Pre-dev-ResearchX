import { Injectable, Logger } from '@nestjs/common';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { ChatMessage } from '../llm/types/llm.types';
import { AgentRegistry } from '../agents/agent.registry';
import {
  IdeaInput,
  TaskDecompositionResponse,
  TaskOutput,
  DecomposedTask,
} from './types/project-manager-ai.types';
import { PROJECT_MANAGER_AI_CONFIG } from './config/project-manager-ai.config';
import {
  buildSystemPrompt,
  buildUserPrompt,
  buildCoverageRepairPrompt,
} from './prompts/project-manager-ai-prompts';
import { parseJsonResponse } from './utils/json-parser.util';
import {
  validateTaskDecompositionResponse,
  validateAndNormalizeTasks,
  validateDependencies,
} from './utils/task-validator.util';
import {
  CoverageTag,
  COVERAGE_TAGS,
} from '../validation/schemas/agent-output.schemas';
import {
  requiredTagsFor,
  missingTags,
  defaultTaskFor,
  detectAgentSkew,
} from '../utils/coverage-policy';
import { BACKEND_FLAGS } from '../../../common/feature-flags';
import { agentValidationMetrics } from '../validation/agent-validation-metrics';

@Injectable()
export class ProjectManagerAIService {
  private readonly logger = new Logger(ProjectManagerAIService.name);

  constructor(
    private readonly llmAdapter: LLMAdapterService,
    private readonly agentRegistry: AgentRegistry,
  ) {}

  /**
   * Analyze idea and decompose into specialized research tasks.
   *
   * Step 11 (coverage tags) flow when `RESILIENCE_V1_COVERAGE` is ON:
   *   1. Compute the required coverage floor from
   *      (implementationIntent, industry).
   *   2. Call the PM LLM with the floor included in the prompt.
   *   3. Backfill `coverage_tags` from the assigned agent if the LLM omitted
   *      them (graceful degradation; agents now declare their tags).
   *   4. If the union of returned tags still misses required tags, run ONE
   *      bounded re-prompt asking only for the missing tags.
   *   5. If the gap persists, append `defaultTaskFor(tag)` backup tasks so
   *      the synthesis pipeline is guaranteed to receive at least one input
   *      per required section. This is a hard floor — never ship a hollow
   *      report just because the LLM was lazy.
   *   6. Detect agent-skew (>50% of tasks routed to a single agent) and emit
   *      a warning metric — this is a "PM-AI degraded" signal even when
   *      coverage looks satisfied.
   *
   * Flag OFF: behaviour matches v0 — `coverage_tags` is always `[]`.
   */
  async decomposeIntoTasks(idea: IdeaInput): Promise<TaskOutput[]> {
    this.logger.log(`Analyzing idea: "${idea.title}"`);

    const required = BACKEND_FLAGS.COVERAGE
      ? requiredTagsFor(idea.implementationIntent, idea.industry)
      : [];

    const response = await this.callLLMForDecomposition(idea, required);

    if (BACKEND_FLAGS.COVERAGE) {
      await this.enforceCoveragePolicy(idea, response, required);
    }

    const tasks = this.processLLMResponse(response, idea);

    this.logger.log(
      `Successfully decomposed idea into ${tasks.length} tasks`,
    );

    return tasks;
  }

  private async callLLMForDecomposition(
    idea: IdeaInput,
    requiredTags: readonly CoverageTag[] = [],
  ): Promise<TaskDecompositionResponse> {
    // Keep the backup agent out of decomposition choices; it is intended as a safety net,
    // not a default assignment target when specialized agents exist.
    const agents = this.agentRegistry
      .getAllMetadata()
      .filter((agent) => agent.id !== 'backup_agent');
    const systemPrompt = buildSystemPrompt(agents);
    const userPrompt = buildUserPrompt(idea, requiredTags);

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

  /**
   * Step 11 — backfill coverage_tags, run a bounded re-prompt if needed,
   * then inject backup-agent tasks for any tag that remains uncovered. The
   * method MUTATES `response.tasks` in place so `processLLMResponse` sees
   * the final shape.
   */
  private async enforceCoveragePolicy(
    idea: IdeaInput,
    response: TaskDecompositionResponse,
    required: readonly CoverageTag[],
  ): Promise<void> {
    if (required.length === 0) return;

    this.backfillCoverageTagsFromAgents(response.tasks);

    const stillMissingAfterBackfill = missingTags(
      required,
      response.tasks.map((t) => t.coverage_tags ?? []),
    );

    if (stillMissingAfterBackfill.length === 0) {
      this.recordSkewIfAny(response.tasks);
      return;
    }

    this.logger.warn(
      `Initial decomposition missing coverage tags: ${stillMissingAfterBackfill.join(', ')} — re-prompting LLM`,
    );
    agentValidationMetrics.recordCoverageGap(
      'before_repair',
      stillMissingAfterBackfill.length,
    );

    try {
      const repair = await this.callLLMForCoverageRepair(
        idea,
        response.tasks,
        stillMissingAfterBackfill,
      );
      response.tasks.push(...repair);
    } catch (err) {
      this.logger.warn(
        `Coverage repair LLM call failed; falling back to backup-agent templates: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const stillMissingAfterRepair = missingTags(
      required,
      response.tasks.map((t) => t.coverage_tags ?? []),
    );

    if (stillMissingAfterRepair.length > 0) {
      this.logger.warn(
        `Coverage gap persists after repair; injecting backup tasks for: ${stillMissingAfterRepair.join(', ')}`,
      );
      agentValidationMetrics.recordCoverageGap(
        'after_repair',
        stillMissingAfterRepair.length,
      );
      for (const tag of stillMissingAfterRepair) {
        const tpl = defaultTaskFor(tag);
        response.tasks.push({
          task_name: tpl.task_name,
          assigned_agent: tpl.assigned_agent,
          coverage_tags: tpl.coverage_tags,
        });
      }
    }

    this.recordSkewIfAny(response.tasks);
  }

  /**
   * If a task lacks coverage_tags, derive them from its assigned agent's
   * declared tags (intersected with the closed vocabulary, since agent
   * definitions are a friendly source — but Zod is the authoritative
   * gatekeeper). Tasks routed to backup_agent stay with an empty array
   * UNLESS we explicitly assign a tag (see backup template injection).
   */
  private backfillCoverageTagsFromAgents(tasks: DecomposedTask[]): void {
    const validTagSet = new Set<CoverageTag>(COVERAGE_TAGS);
    for (const task of tasks) {
      if (task.coverage_tags && task.coverage_tags.length > 0) continue;

      const agent = this.agentRegistry.getMetadata(task.assigned_agent);
      const inferred = (agent?.coverageTags ?? []).filter((t): t is CoverageTag =>
        validTagSet.has(t),
      );
      task.coverage_tags = inferred;
    }
  }

  private async callLLMForCoverageRepair(
    idea: IdeaInput,
    previousTasks: DecomposedTask[],
    missing: readonly CoverageTag[],
  ): Promise<DecomposedTask[]> {
    const agents = this.agentRegistry
      .getAllMetadata()
      .filter((agent) => agent.id !== 'backup_agent');

    const systemPrompt = buildSystemPrompt(agents);
    const userPrompt = buildCoverageRepairPrompt(
      idea,
      missing,
      previousTasks.map((t) => t.task_name),
    );

    const response = await this.llmAdapter.chat({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: PROJECT_MANAGER_AI_CONFIG.DEFAULT_TEMPERATURE,
      max_tokens: PROJECT_MANAGER_AI_CONFIG.DEFAULT_MAX_TOKENS,
      response_format: { type: 'json_object' },
    });

    const parsed = parseJsonResponse<{ tasks?: DecomposedTask[] }>(
      response.content,
      this.logger,
    );
    if (!parsed.tasks || !Array.isArray(parsed.tasks)) {
      this.logger.warn('Coverage repair response missing tasks array');
      return [];
    }

    const validTagSet = new Set<CoverageTag>(COVERAGE_TAGS);
    const missingSet = new Set<CoverageTag>(missing);
    const cleaned: DecomposedTask[] = [];

    for (const t of parsed.tasks) {
      if (!t.task_name || !t.assigned_agent) continue;
      if (!this.agentRegistry.validateAgent(t.assigned_agent)) {
        t.assigned_agent = 'backup_agent';
      }
      const tags = (t.coverage_tags ?? []).filter(
        (tag): tag is CoverageTag => validTagSet.has(tag) && missingSet.has(tag),
      );
      if (tags.length === 0) continue;

      cleaned.push({
        task_name: t.task_name,
        assigned_agent: t.assigned_agent,
        coverage_tags: tags,
        metadata: t.metadata,
      });
    }
    return cleaned;
  }

  private recordSkewIfAny(tasks: DecomposedTask[]): void {
    const skew = detectAgentSkew(tasks);
    if (!skew) return;
    this.logger.warn(
      `Agent skew detected: ${skew.agent} owns ${(skew.share * 100).toFixed(0)}% of tasks (>50% threshold)`,
    );
    agentValidationMetrics.recordAgentSkew(skew.agent, skew.share);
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
        coverage_tags: task.coverage_tags ?? [],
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

}

