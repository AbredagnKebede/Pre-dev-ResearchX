import { ReportFormatter } from './report.formatter';
import type {
  ResearchProjectData,
  SynthesisResults,
  TaskData,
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

const synthesisResults: SynthesisResults = {
  holisticAnalysis: {
    gaps: [],
    cross_references: [],
    thematic_connections: [],
    coherence_issues: [],
  },
  executiveSummary: 'Executive summary',
  nextSteps: 'Next steps',
  benchmarkScores: {
    scores: {
      market_viability: 7,
      implementation_difficulty: 5,
      competitive_advantage: 6,
      financial_feasibility: 6,
      overall_success_probability: 7,
    },
    reasoning: {
      market_viability: { score: 7, factors: [], evidence: [], concerns: [] },
      implementation_difficulty: { score: 5, factors: [], evidence: [], concerns: [] },
      competitive_advantage: { score: 6, factors: [], evidence: [], concerns: [] },
      financial_feasibility: { score: 6, factors: [], evidence: [], concerns: [] },
      overall_success_probability: { score: 7, factors: [], evidence: [], concerns: [] },
    },
  },
};

describe('ReportFormatter evidence rendering', () => {
  it('adds source-backed claims, assumptions, and limitations to final sections', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(projectData, [taskData], synthesisResults);

    expect(report).toContain('Evidence And Source Notes');
    expect(report).toContain('Demand is growing in the cited market.');
    expect(report).toContain('The cited trend continues next year.');
    expect(report).toContain('Only public web evidence was retrieved.');
    expect(report).toContain('https://example.com/source');
  });

  it('exposes degraded synthesis warnings in the final report', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(projectData, [taskData], {
      ...synthesisResults,
      quality: {
        status: 'degraded',
        score: 0.75,
        findings: ['Executive summary used fallback content.'],
        pdfAllowed: true,
      },
    });

    expect(report).toContain('Synthesis Quality Warning');
    expect(report).toContain('Executive summary used fallback content.');
  });
});
