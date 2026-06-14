import { ALL_AGENT_DEFINITIONS } from '../../agents/agent.definitions';
import {
  AGENT_PROMPT_VERSIONS,
  AGENT_SCHEMA_VERSIONS,
  VERSIONED_EXPERT_AGENT_IDS,
  getPromptVersion,
  getSchemaVersion,
} from './agent-prompt-schema-versions';

describe('agent prompt/schema versions', () => {
  it('declares prompt and schema versions for PM, quality judge, and every expert agent', () => {
    expect(getPromptVersion('project_manager_ai')).toBe(
      'project-manager-prompt-v1'
    );
    expect(getSchemaVersion('project_manager_ai')).toBe(
      'project-manager-schema-v1'
    );
    expect(getPromptVersion('quality_judge')).toBe('quality-judge-prompt-v1');
    expect(getSchemaVersion('quality_judge')).toBe('quality-judge-schema-v1');

    const definedAgentIds = ALL_AGENT_DEFINITIONS.map(agent => agent.id).sort();
    expect([...VERSIONED_EXPERT_AGENT_IDS].sort()).toEqual(definedAgentIds);

    for (const agentId of definedAgentIds) {
      expect(
        AGENT_PROMPT_VERSIONS[agentId as keyof typeof AGENT_PROMPT_VERSIONS]
      ).toMatch(/-prompt-v\d+$/);
      expect(
        AGENT_SCHEMA_VERSIONS[agentId as keyof typeof AGENT_SCHEMA_VERSIONS]
      ).toMatch(/-schema-v\d+$/);
    }
  });
});
