import {
  buildExecutiveSummaryUserPrompt,
  buildHolisticAnalysisUserPrompt,
  buildNextStepsUserPrompt,
  buildBenchmarkScoresUserPrompt,
  formatProjectContext,
  formatTaskSectionsForPrompt,
} from './integration-ai-prompts';
import type {
  ResearchProjectData,
  TaskData,
  BenchmarkScoresResponse,
} from '../types/integration-ai.types';

const projectData: ResearchProjectData = {
  id: 'project-1',
  title: 'Evidence-backed startup',
  description: 'A test project',
  industry: 'SaaS',
  targetLocations: ['US'],
  constraints: [],
  budgetRange: null,
  timelineGoal: null,
};

const taskData: TaskData = {
  id: 'task-row-1',
  taskId: 'ST-001',
  taskName: 'Market Analysis',
  assignedAgent: 'market_intelligence_ai',
  markdownReport: '## Market Analysis\n\nDemand is promising.',
  resultData: {
    claims: [
      {
        claim: 'Demand is growing in the cited market.',
        confidence: 'medium',
        evidence_ids: ['src-1'],
      },
    ],
    assumptions: ['The cited trend continues next year.'],
    limitations: ['Only public web evidence was retrieved.'],
    data_freshness: 'Sources retrieved on 2026-05-08.',
    confidence: 'medium',
    retrieval_audit: {
      sources: [
        {
          id: 'src-1',
          title: 'Market demand source',
          url: 'https://example.com/source',
          publisher: 'example.com',
          retrieved_at: '2026-05-08T00:00:00.000Z',
        },
      ],
    },
  },
};

describe('integration AI prompts evidence propagation', () => {
  it('passes claims and source summaries into holistic analysis prompts', () => {
    const prompt = buildHolisticAnalysisUserPrompt(projectData, [taskData]);

    expect(prompt).toContain('Evidence And Source Notes');
    expect(prompt).toContain('Demand is growing in the cited market.');
    expect(prompt).toContain('https://example.com/source');
  });

  it('passes assumptions and limitations into executive summary prompts', () => {
    const prompt = buildExecutiveSummaryUserPrompt(projectData, [taskData]);

    expect(prompt).toContain('The cited trend continues next year.');
    expect(prompt).toContain('Only public web evidence was retrieved.');
  });
});

describe('formatProjectContext', () => {
  it('should_render_budget_and_timeline_when_present', () => {
    const result = formatProjectContext({
      ...projectData,
      budgetRange: '500K-1M',
      timelineGoal: '6 months',
    });

    expect(result).toContain('**Budget Range:** 500K-1M');
    expect(result).toContain('**Timeline Goal:** 6 months');
  });

  it('should_omit_budget_and_timeline_when_null', () => {
    const result = formatProjectContext(projectData);

    expect(result).not.toContain('Budget Range');
    expect(result).not.toContain('Timeline Goal');
  });

  it('should_omit_target_locations_when_empty', () => {
    const result = formatProjectContext({
      ...projectData,
      targetLocations: [],
    });

    expect(result).not.toContain('Target Locations');
  });
});

describe('formatTaskSectionsForPrompt', () => {
  it('should_include_agent_header_when_metadata_requested', () => {
    const result = formatTaskSectionsForPrompt([taskData], true);
    expect(result).toContain('Section 1: Market Analysis');
    expect(result).toContain('**Agent:** market_intelligence_ai');
  });

  it('should_use_placeholder_when_markdown_report_missing', () => {
    const result = formatTaskSectionsForPrompt([
      { ...taskData, markdownReport: null },
    ]);
    expect(result).toContain('No content available');
  });
});

describe('buildNextStepsUserPrompt', () => {
  const benchmark: BenchmarkScoresResponse = {
    scores: {
      market_viability: 7,
      implementation_difficulty: 5,
      competitive_advantage: 6,
      financial_feasibility: 6,
      overall_success_probability: 7,
    },
    reasoning: {} as BenchmarkScoresResponse['reasoning'],
  };

  it('should_embed_benchmark_scores_and_sections', () => {
    const result = buildNextStepsUserPrompt(projectData, [taskData], benchmark);

    expect(result).toContain('Market Viability: 7/10');
    expect(result).toContain('Overall Success Probability: 7/10');
    expect(result).toContain('Market Analysis');
  });
});

describe('buildBenchmarkScoresUserPrompt', () => {
  it('should_embed_findings_and_request_json', () => {
    const result = buildBenchmarkScoresUserPrompt(projectData, [taskData]);

    expect(result).toContain('Market Analysis');
    expect(result).toContain('Return the scores and reasoning as JSON');
  });

  it('should_use_placeholder_for_missing_report', () => {
    const result = buildBenchmarkScoresUserPrompt(projectData, [
      { ...taskData, markdownReport: null },
    ]);

    expect(result).toContain('No content available');
  });
});
