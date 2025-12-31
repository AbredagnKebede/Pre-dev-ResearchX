/**
 * Project Manager AI Service Configuration
 * 
 * Centralized configuration constants for the Project Manager AI Service.
 * This improves maintainability and makes it easy to adjust behavior.
 */

export const PROJECT_MANAGER_AI_CONFIG = {
  // Task ID configuration
  TASK_ID_PREFIX: 'ST-',
  
  // Task count constraints
  MIN_TASKS: 1,
  MAX_TASKS: 10,
  
  // LLM configuration
  DEFAULT_TEMPERATURE: 0.3,
  DEFAULT_MAX_TOKENS: 8000,
  
  // Fallback tasks (used when LLM fails)
  FALLBACK_TASKS: [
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
  ],
} as const;

