/**
 * Project Manager AI Service Prompts
 * 
 * This file contains all system and user prompts for the Project Manager AI Service.
 * Separating prompts from service logic improves maintainability and allows
 * for easier prompt versioning and testing.
 */

import { AgentMetadata } from '../../agents/agent.interface';
import { IdeaInput } from '../types/project-manager-ai.types';

// ============================================================================
// System Prompt Template
// ============================================================================

/**
 * Base system prompt template for task decomposition
 * This template is populated with dynamic agent information at runtime
 */
export const TASK_DECOMPOSITION_SYSTEM_PROMPT_TEMPLATE = `You are an expert research project manager specializing in business idea analysis and research task decomposition.

Your role:
1. Analyze business ideas for complexity, scope, and research requirements
2. Decompose ideas into specialized research sub-tasks
3. Assign tasks to appropriate expert AI agents
4. Define success criteria and dependencies
5. Estimate completion times

Available Expert Agents:
{AGENT_LIST}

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

// ============================================================================
// Prompt Building Utilities
// ============================================================================

/**
 * Format agent list for inclusion in system prompt
 */
export function formatAgentList(agents: AgentMetadata[]): string {
  return agents
    .map(
      (agent) =>
        `- ${agent.id}: ${agent.description} (Capabilities: ${agent.capabilities.join(', ')})`,
    )
    .join('\n');
}

/**
 * Build system prompt with dynamic agent information
 */
export function buildSystemPrompt(agents: AgentMetadata[]): string {
  const agentList = formatAgentList(agents);
  return TASK_DECOMPOSITION_SYSTEM_PROMPT_TEMPLATE.replace(
    '{AGENT_LIST}',
    agentList,
  );
}

/**
 * Format idea input for user prompt
 */
function formatIdeaInput(idea: IdeaInput): string {
  const parts: string[] = [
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

  return parts.join('\n');
}

// ============================================================================
// User Prompt Builder
// ============================================================================

/**
 * Build user prompt for task decomposition
 */
export function buildUserPrompt(idea: IdeaInput): string {
  const ideaDetails = formatIdeaInput(idea);

  return `Analyze the following business idea and decompose it into specialized research tasks.

Business Idea:
${ideaDetails}

Requirements:
1. Analyze complexity and scope of the idea
2. Generate 3-8 specialized research tasks that comprehensively cover all relevant areas
3. Assign each task to the most appropriate expert agent
4. Define dependencies (which tasks can run in parallel, which must be sequential)
5. Estimate completion time for each task (in minutes, realistic estimates)
6. Define success criteria for each task (deliverables, quality metrics, completion requirements)
7. Consider industry-specific requirements and constraints

Return a JSON object with tasks, dependencies, estimated_total_time_minutes, and execution_order.`;
}

