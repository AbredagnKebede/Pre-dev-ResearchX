import { Logger } from '@nestjs/common';
import {
  validateTaskDecompositionResponse,
  validateAndNormalizeTasks,
  validateDependencies,
  ValidationConfig,
} from './task-validator.util';
import type {
  TaskDecompositionResponse,
  DecomposedTask,
} from '../types/project-manager-ai.types';

const CONFIG: ValidationConfig = {
  minTasks: 2,
  maxTasks: 4,
  defaultAgent: 'market_intelligence_ai',
};

function makeTask(overrides: Partial<DecomposedTask> = {}): DecomposedTask {
  return {
    task_name: overrides.task_name ?? 'Market Analysis',
    assigned_agent: overrides.assigned_agent ?? 'market_intelligence_ai',
    ...overrides,
  };
}

function makeLogger(): Logger {
  const logger = new Logger('test');
  jest.spyOn(logger, 'warn').mockImplementation(() => {});
  return logger;
}

describe('validateTaskDecompositionResponse', () => {
  it('should_throw_when_tasks_field_is_missing', () => {
    expect(() =>
      validateTaskDecompositionResponse({} as TaskDecompositionResponse, CONFIG)
    ).toThrow('Response missing tasks array');
  });

  it('should_throw_when_tasks_is_not_an_array', () => {
    const response = { tasks: 'nope' } as unknown as TaskDecompositionResponse;
    expect(() => validateTaskDecompositionResponse(response, CONFIG)).toThrow(
      'Response missing tasks array'
    );
  });

  it('should_throw_when_task_count_is_below_minimum', () => {
    const response: TaskDecompositionResponse = { tasks: [makeTask()] };
    expect(() => validateTaskDecompositionResponse(response, CONFIG)).toThrow(
      'Too few tasks: 1 (minimum: 2)'
    );
  });

  it('should_truncate_and_warn_when_task_count_exceeds_maximum', () => {
    const logger = makeLogger();
    const response: TaskDecompositionResponse = {
      tasks: [
        makeTask({ task_name: 'a' }),
        makeTask({ task_name: 'b' }),
        makeTask({ task_name: 'c' }),
        makeTask({ task_name: 'd' }),
        makeTask({ task_name: 'e' }),
      ],
    };

    const result = validateTaskDecompositionResponse(response, CONFIG, logger);

    expect(result.tasks).toHaveLength(CONFIG.maxTasks);
    expect(result.tasks.map(t => t.task_name)).toEqual(['a', 'b', 'c', 'd']);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Too many tasks: 5')
    );
  });

  it('should_return_response_unchanged_when_count_is_within_bounds', () => {
    const response: TaskDecompositionResponse = {
      tasks: [makeTask({ task_name: 'a' }), makeTask({ task_name: 'b' })],
    };

    const result = validateTaskDecompositionResponse(response, CONFIG);

    expect(result.tasks).toHaveLength(2);
  });
});

describe('validateAndNormalizeTasks', () => {
  const allowAll = (): boolean => true;

  it('should_throw_when_task_name_is_missing', () => {
    const tasks = [makeTask({ task_name: '' })];
    expect(() => validateAndNormalizeTasks(tasks, allowAll, CONFIG)).toThrow(
      'Task missing required fields: task_name, assigned_agent'
    );
  });

  it('should_throw_when_assigned_agent_is_missing', () => {
    const tasks = [makeTask({ assigned_agent: '' })];
    expect(() => validateAndNormalizeTasks(tasks, allowAll, CONFIG)).toThrow(
      'Task missing required fields: task_name, assigned_agent'
    );
  });

  it('should_remap_to_default_agent_and_warn_when_agent_is_invalid', () => {
    const logger = makeLogger();
    const tasks = [makeTask({ assigned_agent: 'unknown_ai' })];
    const validateAgent = (id: string): boolean => id !== 'unknown_ai';

    const result = validateAndNormalizeTasks(
      tasks,
      validateAgent,
      CONFIG,
      logger
    );

    expect(result[0]?.assigned_agent).toBe(CONFIG.defaultAgent);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Invalid agent "unknown_ai"')
    );
  });

  it('should_keep_valid_agents_untouched', () => {
    const tasks = [makeTask({ assigned_agent: 'finance_ai' })];

    const result = validateAndNormalizeTasks(tasks, allowAll, CONFIG);

    expect(result[0]?.assigned_agent).toBe('finance_ai');
  });
});

describe('validateDependencies', () => {
  const tasks = [makeTask({ task_name: 'A' }), makeTask({ task_name: 'B' })];

  it('should_warn_when_dependency_references_unknown_task_id', () => {
    const logger = makeLogger();

    validateDependencies([{ task_id: 'Z', depends_on: ['A'] }], tasks, logger);

    expect(logger.warn).toHaveBeenCalledWith(
      'Dependency references unknown task: Z'
    );
  });

  it('should_warn_when_depends_on_references_unknown_task', () => {
    const logger = makeLogger();

    validateDependencies([{ task_id: 'A', depends_on: ['Q'] }], tasks, logger);

    expect(logger.warn).toHaveBeenCalledWith(
      'Dependency references unknown task: Q'
    );
  });

  it('should_warn_when_task_depends_on_itself', () => {
    const logger = makeLogger();

    validateDependencies([{ task_id: 'A', depends_on: ['A'] }], tasks, logger);

    expect(logger.warn).toHaveBeenCalledWith(
      'Circular dependency detected for task: A'
    );
  });

  it('should_not_warn_when_all_dependencies_are_valid', () => {
    const logger = makeLogger();

    validateDependencies([{ task_id: 'A', depends_on: ['B'] }], tasks, logger);

    expect(logger.warn).not.toHaveBeenCalled();
  });
});
