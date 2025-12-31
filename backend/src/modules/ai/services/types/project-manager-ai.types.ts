/**
 * Project Manager AI Service Types
 * 
 * Centralized type definitions for the Project Manager AI Service.
 * This improves type safety and maintainability across the module.
 */

export interface IdeaInput {
  title: string;
  description: string;
  industry?: string;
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
  task_id: string;
  task_name: string;
  assigned_agent: string;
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
}

