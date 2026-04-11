import {
  buildExecutiveSummaryUserPrompt,
  buildHolisticAnalysisUserPrompt,
} from './integration-ai-prompts';
import type { ResearchProjectData, TaskData } from '../types/integration-ai.types';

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
