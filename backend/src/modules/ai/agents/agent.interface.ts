/**
 * Expert Agent Interface
 * Defines the contract for all expert AI agents
 */

import type { CoverageTag } from '../validation/schemas/agent-output.schemas';
import type {
  RetrievedEvidence,
  RetrievalMetadata,
} from '../retrieval/retrieval.types';

export interface TaskContext {
  task_id: string;
  task_name: string;
  assigned_agent: string;
  research_project_id: string;
  tenant_id?: string;
  tenant_tier?: string;
  research_project?: {
    title: string;
    description: string;
    industry?: string;
    targetLocations?: string[];
    constraints?: string[];
    budgetRange?: string;
    timelineGoal?: string;
  };
  retrieved_evidence?: RetrievedEvidence[];
  retrieval_meta?: RetrievalMetadata;
}

export interface AgentResult {
  result_data: Record<string, unknown>;
  markdown_report: string;
}

export interface ExpertAgent {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  knowledgeSources: string[];
  outputSchema: {
    result_data: Record<string, unknown>;
    markdown_sections: string[];
  };
  /**
   * Step 11 — coverage tags this agent CAN satisfy. The Project Manager AI
   * uses this to route tasks; the coverage policy uses it to verify the
   * decomposition meets the project's required floor. Optional so legacy
   * agents without explicit tags still load (they'll be invisible to the
   * coverage check, which is the safe default — they simply don't satisfy
   * any required tag).
   */
  coverageTags?: CoverageTag[];
  execute: (context: TaskContext) => Promise<AgentResult>;
}

export interface AgentMetadata {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  knowledgeSources: string[];
  outputSchema: {
    result_data: Record<string, unknown>;
    markdown_sections: string[];
  };
  coverageTags?: CoverageTag[];
}
