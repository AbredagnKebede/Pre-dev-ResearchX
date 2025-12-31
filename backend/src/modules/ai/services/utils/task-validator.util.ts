/**
 * Task Validation Utilities
 * 
 * Reusable utilities for validating task decomposition responses.
 * Ensures data integrity and proper structure.
 */

import { Logger } from '@nestjs/common';
import {
  TaskDecompositionResponse,
  DecomposedTask,
} from '../types/project-manager-ai.types';

export interface ValidationConfig {
  minTasks: number;
  maxTasks: number;
  defaultAgent: string;
}

/**
 * Validate task decomposition response structure
 */
export function validateTaskDecompositionResponse(
  response: TaskDecompositionResponse,
  config: ValidationConfig,
  logger?: Logger,
): TaskDecompositionResponse {
  if (!response.tasks || !Array.isArray(response.tasks)) {
    throw new Error('Response missing tasks array');
  }

  if (response.tasks.length < config.minTasks) {
    throw new Error(
      `Too few tasks: ${response.tasks.length} (minimum: ${config.minTasks})`,
    );
  }

  if (response.tasks.length > config.maxTasks) {
    logger?.warn(
      `Too many tasks: ${response.tasks.length} (maximum: ${config.maxTasks}), truncating`,
    );
    response.tasks = response.tasks.slice(0, config.maxTasks);
  }

  return response;
}

/**
 * Validate and normalize individual tasks
 */
export function validateAndNormalizeTasks(
  tasks: DecomposedTask[],
  validateAgent: (agentId: string) => boolean,
  config: ValidationConfig,
  logger?: Logger,
): DecomposedTask[] {
  for (const task of tasks) {
    if (!task.task_name || !task.assigned_agent) {
      throw new Error(
        'Task missing required fields: task_name, assigned_agent',
      );
    }

    if (!validateAgent(task.assigned_agent)) {
      logger?.warn(
        `Invalid agent "${task.assigned_agent}", mapping to ${config.defaultAgent}`,
      );
      task.assigned_agent = config.defaultAgent;
    }
  }

  return tasks;
}

/**
 * Validate task dependencies
 */
export function validateDependencies(
  dependencies: Array<{ task_id: string; depends_on: string[] }>,
  tasks: DecomposedTask[],
  logger?: Logger,
): void {
  const taskNames = new Set(tasks.map((t) => t.task_name));

  for (const dep of dependencies) {
    if (!taskNames.has(dep.task_id)) {
      logger?.warn(
        `Dependency references unknown task: ${dep.task_id}`,
      );
      continue;
    }

    for (const dependsOn of dep.depends_on) {
      if (!taskNames.has(dependsOn)) {
        logger?.warn(
          `Dependency references unknown task: ${dependsOn}`,
        );
      }
    }

    if (dep.depends_on.includes(dep.task_id)) {
      logger?.warn(`Circular dependency detected for task: ${dep.task_id}`);
    }
  }
}

