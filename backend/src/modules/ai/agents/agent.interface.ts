/**
 * Expert Agent Interface
 * Defines the contract for all expert AI agents
 */

export interface TaskContext {
  task_id: string;
  task_name: string;
  assigned_agent: string;
  research_project_id: string;
  research_project?: {
    title: string;
    description: string;
    industry?: string;
    targetLocations?: string[];
    constraints?: string[];
    budgetRange?: string;
    timelineGoal?: string;
  };
}

export interface AgentResult {
  result_data: Record<string, any>;
  markdown_report: string;
}

export interface ExpertAgent {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  knowledgeSources: string[];
  outputSchema: {
    result_data: Record<string, any>;
    markdown_sections: string[];
  };
  execute: (context: TaskContext) => Promise<AgentResult>;
}

export interface AgentMetadata {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  knowledgeSources: string[];
  outputSchema: {
    result_data: Record<string, any>;
    markdown_sections: string[];
  };
}

