import { Injectable, Logger } from '@nestjs/common';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { ChatMessage } from '../llm/types/llm.types';

interface IdeaInput {
  title: string;
  description: string;
  industry?: string;
  targetLocations?: string[];
  constraints?: string[];
  budgetRange?: string;
  timelineGoal?: string;
}

interface TaskMetadata {
  estimated_time_minutes: number;
  complexity: 'low' | 'medium' | 'high';
  priority: 'low' | 'medium' | 'high';
  dependencies: string[];
  success_criteria: {
    deliverables: string[];
    quality_metrics: string[];
    completion_requirements: string[];
  };
}

interface DecomposedTask {
  task_id: string;
  task_name: string;
  assigned_agent: string;
  metadata?: TaskMetadata;
}

interface TaskDecompositionResponse {
  tasks: DecomposedTask[];
  dependencies?: Array<{
    task_id: string;
    depends_on: string[];
  }>;
  estimated_total_time_minutes?: number;
  execution_order?: string[];
}

const VALID_AGENTS = [
  'market_intelligence_ai',
  'consumer_psychology_ai',
  'engineering_ai',
  'legal_policy_ai',
  'finance_ai',
  'marketing_ai',
  'risk_analysis_ai',
  'osint_ai',
] as const;

@Injectable()
export class ProjectManagerAIService {
  private readonly logger = new Logger(ProjectManagerAIService.name);
  private readonly TASK_ID_PREFIX = 'ST-';
  private readonly MIN_TASKS = 1;
  private readonly MAX_TASKS = 10;
  private readonly DEFAULT_TEMPERATURE = 0.3;
  private readonly DEFAULT_MAX_TOKENS = 8000;

  constructor(private readonly llmAdapter: LLMAdapterService) {}

  /**
   * Analyze idea and decompose into specialized research tasks
   * @param idea Idea submission data
   * @returns Array of tasks to be executed
   */
  async decomposeIntoTasks(idea: IdeaInput): Promise<Array<{
    task_id: string;
    task_name: string;
    assigned_agent: string;
  }>> {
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
    const systemPrompt = this.buildSystemPrompt();
    const userPrompt = this.buildUserPrompt(idea);

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    this.logger.debug('Calling LLM for task decomposition');

    const response = await this.llmAdapter.chat({
      messages,
      temperature: this.DEFAULT_TEMPERATURE,
      max_tokens: this.DEFAULT_MAX_TOKENS,
      response_format: { type: 'json_object' },
    });

    return this.parseAndValidateResponse(response.content);
  }

  private buildSystemPrompt(): string {
    return `You are an expert research project manager specializing in business idea analysis and research task decomposition.

Your role:
1. Analyze business ideas for complexity, scope, and research requirements
2. Decompose ideas into specialized research sub-tasks
3. Assign tasks to appropriate expert AI agents
4. Define success criteria and dependencies
5. Estimate completion times

Available Expert Agents:
- market_intelligence_ai: Competitive analysis, market sizing, SWOT analysis, industry trends
- consumer_psychology_ai: Target audience profiles, behavior analysis, psychographics, pain points
- engineering_ai: Tech stack recommendations, architecture design, development timeline, technical feasibility
- legal_policy_ai: Regulatory requirements, compliance checklist, legal risk assessment, policy analysis
- finance_ai: Startup costs, revenue projections, funding options, financial modeling
- marketing_ai: Go-to-market strategy, marketing channels, messaging, growth tactics
- risk_analysis_ai: Risk identification, mitigation strategies, probability assessment, failure analysis
- osint_ai: IP analysis, funding opportunities, hiring signals, sentiment analysis, open-source intelligence

Task ID Format: ST-001, ST-002, ST-003, etc. (you will provide task names, IDs will be generated sequentially)

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must be properly formatted and complete (all strings closed, all brackets matched)
- Return valid JSON with "tasks" array
- Each task must have: task_name, assigned_agent
- Include metadata: estimated_time_minutes, complexity, priority, dependencies, success_criteria
- Dependencies should reference task names (not IDs)
- Generate 3-8 tasks based on idea complexity
- Ensure comprehensive coverage of all relevant research areas
- Keep task names and descriptions concise to avoid response truncation
- Escape all special characters in strings properly

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations. The response must be valid, parseable JSON.

Always return valid JSON matching this structure:
{
  "tasks": [
    {
      "task_name": "Competitive Landscape Analysis",
      "assigned_agent": "market_intelligence_ai",
      "metadata": {
        "estimated_time_minutes": 45,
        "complexity": "medium",
        "priority": "high",
        "dependencies": [],
        "success_criteria": {
          "deliverables": ["Competitor list", "Market share analysis", "SWOT comparison"],
          "quality_metrics": ["At least 5 competitors identified", "Market size quantified"],
          "completion_requirements": ["All major competitors analyzed", "Market gaps identified"]
        }
      }
    }
  ],
  "dependencies": [
    {
      "task_id": "task_name_2",
      "depends_on": ["task_name_1"]
    }
  ],
  "estimated_total_time_minutes": 180,
  "execution_order": ["task_name_1", "task_name_2"]
}`;
  }

  private buildUserPrompt(idea: IdeaInput): string {
    const parts: string[] = [
      `Analyze the following business idea and decompose it into specialized research tasks.`,
      ``,
      `Business Idea:`,
      `Title: ${idea.title}`,
      `Description: ${idea.description}`,
    ];

    if (idea.industry) {
      parts.push(`Industry: ${idea.industry}`);
    }

    if (idea.targetLocations && idea.targetLocations.length > 0) {
      parts.push(`Target Locations: ${idea.targetLocations.join(', ')}`);
    }

    if (idea.constraints && idea.constraints.length > 0) {
      parts.push(`Constraints: ${idea.constraints.join(', ')}`);
    }

    if (idea.budgetRange) {
      parts.push(`Budget Range: ${idea.budgetRange}`);
    }

    if (idea.timelineGoal) {
      parts.push(`Timeline Goal: ${idea.timelineGoal}`);
    }

    parts.push(
      ``,
      `Requirements:`,
      `1. Analyze complexity and scope of the idea`,
      `2. Generate 3-8 specialized research tasks that comprehensively cover all relevant areas`,
      `3. Assign each task to the most appropriate expert agent`,
      `4. Define dependencies (which tasks can run in parallel, which must be sequential)`,
      `5. Estimate completion time for each task (in minutes, realistic estimates)`,
      `6. Define success criteria for each task (deliverables, quality metrics, completion requirements)`,
      `7. Consider industry-specific requirements and constraints`,
      ``,
      `Return a JSON object with tasks, dependencies, estimated_total_time_minutes, and execution_order.`,
    );

    return parts.join('\n');
  }

  private parseAndValidateResponse(
    content: string,
  ): TaskDecompositionResponse {
    try {
      // Clean content: remove markdown code blocks if present
      let cleanedContent = this.cleanJsonResponse(content);
      
      // Validate JSON structure before parsing
      cleanedContent = this.validateAndFixJson(cleanedContent);
      
      const parsed = JSON.parse(cleanedContent) as TaskDecompositionResponse;

      if (!parsed.tasks || !Array.isArray(parsed.tasks)) {
        throw new Error('Response missing tasks array');
      }

      if (parsed.tasks.length < this.MIN_TASKS) {
        throw new Error(`Too few tasks: ${parsed.tasks.length} (minimum: ${this.MIN_TASKS})`);
      }

      if (parsed.tasks.length > this.MAX_TASKS) {
        this.logger.warn(
          `Too many tasks: ${parsed.tasks.length} (maximum: ${this.MAX_TASKS}), truncating`,
        );
        parsed.tasks = parsed.tasks.slice(0, this.MAX_TASKS);
      }

      for (const task of parsed.tasks) {
        if (!task.task_name || !task.assigned_agent) {
          throw new Error('Task missing required fields: task_name, assigned_agent');
        }

        if (!VALID_AGENTS.includes(task.assigned_agent as any)) {
          this.logger.warn(
            `Invalid agent "${task.assigned_agent}", mapping to market_intelligence_ai`,
          );
          task.assigned_agent = 'market_intelligence_ai';
        }
      }

      if (parsed.dependencies) {
        this.validateDependencies(parsed.dependencies, parsed.tasks);
      }

      return parsed;
    } catch (error) {
      if (error instanceof SyntaxError) {
        // Log the problematic content for debugging (truncated to avoid log spam)
        const contentPreview = content.substring(0, 500);
        const contentLength = content.length;
        this.logger.error(
          `JSON parse error: ${error.message}. Content length: ${contentLength}, Preview: ${contentPreview}...`,
        );
        throw new Error(`Invalid JSON response: ${error.message}`);
      }
      throw error;
    }
  }

  private validateAndFixJson(content: string): string {
    let fixed = content.trim();
    
    // Check if JSON appears to be truncated (unclosed brackets/braces)
    // Count braces and brackets, but ignore those inside strings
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
    
    // If JSON appears incomplete, try to close unclosed structures
    if (openBraces > closeBraces) {
      this.logger.warn(
        `JSON appears incomplete: ${openBraces} open braces vs ${closeBraces} close braces. Attempting to close...`,
      );
      const missingBraces = openBraces - closeBraces;
      // Remove any trailing comma before adding closing braces
      fixed = fixed.replace(/,\s*$/, '');
      fixed += '}'.repeat(missingBraces);
    }
    
    if (openBrackets > closeBrackets) {
      this.logger.warn(
        `JSON appears incomplete: ${openBrackets} open brackets vs ${closeBrackets} close brackets. Attempting to close...`,
      );
      const missingBrackets = openBrackets - closeBrackets;
      // Remove any trailing comma before adding closing brackets
      fixed = fixed.replace(/,\s*$/, '');
      fixed += ']'.repeat(missingBrackets);
    }
    
    return fixed;
  }

  private cleanJsonResponse(content: string): string {
    // Remove markdown code blocks (```json ... ``` or ``` ... ```)
    let cleaned = content.trim();
    
    // Remove opening markdown code block
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, '');
    
    // Remove closing markdown code block
    cleaned = cleaned.replace(/\n?```\s*$/i, '');
    
    // Trim whitespace
    cleaned = cleaned.trim();
    
    // If still wrapped in code blocks, try more aggressive cleaning
    const jsonMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (jsonMatch && jsonMatch[1]) {
      cleaned = jsonMatch[1].trim();
    }
    
    return cleaned;
  }

  private validateDependencies(
    dependencies: Array<{ task_id: string; depends_on: string[] }>,
    tasks: DecomposedTask[],
  ): void {
    const taskNames = new Set(tasks.map((t) => t.task_name));

    for (const dep of dependencies) {
      if (!taskNames.has(dep.task_id)) {
        this.logger.warn(
          `Dependency references unknown task: ${dep.task_id}`,
        );
        continue;
      }

      for (const dependsOn of dep.depends_on) {
        if (!taskNames.has(dependsOn)) {
          this.logger.warn(
            `Dependency references unknown task: ${dependsOn}`,
          );
        }
      }

      if (dep.depends_on.includes(dep.task_id)) {
        this.logger.warn(`Circular dependency detected for task: ${dep.task_id}`);
      }
    }
  }

  private processLLMResponse(
    response: TaskDecompositionResponse,
    _idea: IdeaInput,
  ): Array<{
    task_id: string;
    task_name: string;
    assigned_agent: string;
  }> {
    const tasks: Array<{
      task_id: string;
      task_name: string;
      assigned_agent: string;
    }> = [];

    for (let i = 0; i < response.tasks.length; i++) {
      const task = response.tasks[i];
      if (!task) {
        continue;
      }

      const taskId = `${this.TASK_ID_PREFIX}${String(i + 1).padStart(3, '0')}`;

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

  private getFallbackTasks(_idea: IdeaInput): Array<{
    task_id: string;
    task_name: string;
    assigned_agent: string;
  }> {
    this.logger.warn('Using fallback task list due to LLM failure');

    return [
      {
        task_id: 'ST-001',
        task_name: 'Market Intelligence Analysis',
        assigned_agent: 'market_intelligence_ai',
      },
      {
        task_id: 'ST-002',
        task_name: 'Financial Feasibility Study',
        assigned_agent: 'finance_ai',
      },
      {
        task_id: 'ST-003',
        task_name: 'Technical Feasibility Assessment',
        assigned_agent: 'engineering_ai',
      },
    ];
  }
}

