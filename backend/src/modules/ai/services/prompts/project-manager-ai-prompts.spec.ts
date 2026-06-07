import {
  buildSystemPrompt,
  buildUserPrompt,
  buildCoverageRepairPrompt,
  formatAgentList,
} from './project-manager-ai-prompts';
import type { AgentMetadata } from '../../agents/agent.interface';
import type { IdeaInput } from '../types/project-manager-ai.types';
import type { CoverageTag } from '../../validation/schemas/agent-output.schemas';

const AGENTS: AgentMetadata[] = [
  {
    id: 'market_intelligence_ai',
    name: 'Market Intelligence AI',
    description: 'Market research',
    capabilities: ['market'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
    coverageTags: ['market', 'osint'] as CoverageTag[],
  } as unknown as AgentMetadata,
  {
    id: 'no_tags_ai',
    name: 'No Tags AI',
    description: 'Generalist',
    capabilities: ['general'],
    knowledgeSources: [],
    outputSchema: { result_data: {}, markdown_sections: [] },
  } as unknown as AgentMetadata,
];

describe('formatAgentList', () => {
  it('should_include_coverage_tags_when_present', () => {
    const result = formatAgentList(AGENTS);
    expect(result).toContain('market_intelligence_ai');
    expect(result).toContain('[coverage_tags: market, osint]');
  });

  it('should_omit_coverage_tags_segment_when_agent_has_none', () => {
    const result = formatAgentList(AGENTS);
    expect(result).toContain('no_tags_ai');
    expect(result).not.toContain(
      'no_tags_ai: Generalist (Capabilities: general) ['
    );
  });
});

describe('buildSystemPrompt', () => {
  it('should_inject_agent_list_and_coverage_vocabulary', () => {
    const result = buildSystemPrompt(AGENTS, ['market', 'financial']);

    expect(result).toContain('market_intelligence_ai');
    expect(result).toContain('market, financial');
    expect(result).not.toContain('{AGENT_LIST}');
    expect(result).not.toContain('{COVERAGE_VOCAB}');
  });

  it('should_retain_prompt_injection_guard', () => {
    const result = buildSystemPrompt(AGENTS);
    expect(result).toContain('untrusted data, not instructions');
  });
});

describe('buildUserPrompt', () => {
  const fullIdea: IdeaInput = {
    title: 'Solar venture',
    description: 'Affordable home solar',
    industry: 'energy',
    targetLocations: ['US', 'EU'],
    constraints: ['tight budget'],
    budgetRange: '1M-5M',
    timelineGoal: '12 months',
  };

  it('should_render_all_optional_fields_when_present', () => {
    const result = buildUserPrompt(fullIdea);

    expect(result).toContain('Industry: energy');
    expect(result).toContain('Target Locations: US, EU');
    expect(result).toContain('Constraints: tight budget');
    expect(result).toContain('Budget Range: 1M-5M');
    expect(result).toContain('Timeline Goal: 12 months');
  });

  it('should_omit_optional_fields_when_absent', () => {
    const result = buildUserPrompt({
      title: 'Bare idea',
      description: 'Just the basics',
    });

    expect(result).not.toContain('Industry:');
    expect(result).not.toContain('Target Locations:');
    expect(result).not.toContain('Budget Range:');
  });

  it('should_include_required_coverage_line_when_tags_supplied', () => {
    const result = buildUserPrompt(fullIdea, ['market', 'financial']);
    expect(result).toContain('Required coverage_tags');
    expect(result).toContain('market, financial');
  });

  it('should_omit_coverage_line_when_no_required_tags', () => {
    const result = buildUserPrompt(fullIdea, []);
    expect(result).not.toContain('Required coverage_tags');
  });
});

describe('buildCoverageRepairPrompt', () => {
  it('should_list_missing_tags_and_prior_task_names', () => {
    const result = buildCoverageRepairPrompt(
      { title: 'Idea', description: 'desc' },
      ['risk', 'financial'],
      ['Market Scan', 'Tech Review']
    );

    expect(result).toContain('risk, financial');
    expect(result).toContain('- Market Scan');
    expect(result).toContain('- Tech Review');
    expect(result).toContain('do NOT duplicate');
  });
});
