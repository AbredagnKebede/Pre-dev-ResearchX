/**
 * Project Manager AI Service Types
 *
 * Centralized type definitions for the Project Manager AI Service.
 * This improves type safety and maintainability across the module.
 */

import type { CoverageTag } from '../../validation/schemas/agent-output.schemas';

export interface IdeaInput {
  researchProjectId?: string;
  tenantId?: string;
  subscriptionTier?: string;
  title: string;
  description: string;
  industry?: string;
  implementationIntent?: string;
  targetLocations?: string[];
  constraints?: string[];
  budgetRange?: string;
  timelineGoal?: string;
}

export interface TaskMetadata {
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

export interface DecomposedTask {
  // task_id is intentionally optional — the LLM never returns one (the
  // prompt explicitly tells it that IDs will be assigned sequentially in
  // `processLLMResponse`). Marking it optional makes the type honest about
  // the wire shape and lets us safely append synthetic backup tasks before
  // the ID-assignment pass.
  task_id?: string;
  task_name: string;
  assigned_agent: string;
  // Step 11: closed-enum coverage tags this task satisfies. Optional in the
  // wire format because the LLM may omit them — the service backfills from
  // the assigned agent's `coverageTags` and re-prompts on coverage gaps.
  coverage_tags?: CoverageTag[];
  metadata?: TaskMetadata;
}

export interface TaskDecompositionResponse {
  tasks: DecomposedTask[];
  dependencies?: Array<{
    task_id: string;
    depends_on: string[];
  }>;
  estimated_total_time_minutes?: number;
  execution_order?: string[];
}

export interface TaskOutput {
  task_id: string;
  task_name: string;
  assigned_agent: string;
  coverage_tags: CoverageTag[];
}

