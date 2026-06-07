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
      implementation_difficulty: {
        score: 5,
        factors: [],
        evidence: [],
        concerns: [],
      },
      competitive_advantage: {
        score: 6,
        factors: [],
        evidence: [],
        concerns: [],
      },
      financial_feasibility: {
        score: 6,
        factors: [],
        evidence: [],
        concerns: [],
      },
      overall_success_probability: {
        score: 7,
        factors: [],
        evidence: [],
        concerns: [],
      },
    },
  },
};

describe('ReportFormatter evidence rendering', () => {
  it('adds source-backed claims, assumptions, and limitations to final sections', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(
      projectData,
      [taskData],
      synthesisResults
    );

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

  it('falls_back_to_generic_warning_when_degraded_without_findings', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(projectData, [taskData], {
      ...synthesisResults,
      quality: {
        status: 'degraded',
        score: 0.75,
        findings: [],
        pdfAllowed: true,
      },
    });

    expect(report).toContain('Synthesis Quality Warning');
    expect(report).toContain('used a fallback path');
  });
});

describe('ReportFormatter cross-references', () => {
  const finance: TaskData = {
    id: 'task-row-2',
    taskId: 'ST-002',
    taskName: 'Financial Feasibility',
    assignedAgent: 'finance_ai',
    markdownReport: '## Financial Feasibility\n\nMargins look healthy.',
    resultData: {},
  };

  it('injects_see_also_links_between_related_sections', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(
      projectData,
      [taskData, finance],
      {
        ...synthesisResults,
        holisticAnalysis: {
          gaps: [],
          thematic_connections: [],
          coherence_issues: [],
          cross_references: [
            {
              from_section: 'Market Analysis',
              to_section: 'Financial Feasibility',
              reason: 'Demand drives revenue',
            },
          ],
        },
      }
    );

    expect(report).toContain(
      '**See also:** [Financial Feasibility](#section-2)'
    );
    expect(report).toContain('Demand drives revenue');
  });

  it('omits_cross_reference_when_target_section_is_absent', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(projectData, [taskData], {
      ...synthesisResults,
      holisticAnalysis: {
        gaps: [],
        thematic_connections: [],
        coherence_issues: [],
        cross_references: [
          {
            from_section: 'Market Analysis',
            to_section: 'Nonexistent Section',
            reason: 'Dangling reference',
          },
        ],
      },
    });

    expect(report).not.toContain('See also');
  });
});

describe('ReportFormatter benchmark rendering', () => {
  function withScores(
    scores: Record<string, number>,
    reasoning: SynthesisResults['benchmarkScores']['reasoning']
  ): SynthesisResults {
    return {
      ...synthesisResults,
      benchmarkScores: {
        scores: {
          market_viability: scores.market_viability ?? 5,
          implementation_difficulty: scores.implementation_difficulty ?? 5,
          competitive_advantage: scores.competitive_advantage ?? 5,
          financial_feasibility: scores.financial_feasibility ?? 5,
          overall_success_probability: scores.overall_success_probability ?? 5,
        },
        reasoning,
      },
    };
  }

  it('renders_all_score_assessment_tiers', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(
      projectData,
      [taskData],
      withScores(
        {
          market_viability: 9,
          competitive_advantage: 7,
          financial_feasibility: 5,
          overall_success_probability: 2,
          implementation_difficulty: 5,
        },
        synthesisResults.benchmarkScores.reasoning
      )
    );

    expect(report).toContain('Excellent');
    expect(report).toContain('Good');
    expect(report).toContain('Moderate');
    expect(report).toContain('Needs Improvement');
  });

  it('renders_all_difficulty_assessment_tiers', () => {
    const formatter = new ReportFormatter();

    const veryHard = formatter.assembleFinalReport(
      projectData,
      [taskData],
      withScores(
        { implementation_difficulty: 9 },
        synthesisResults.benchmarkScores.reasoning
      )
    );
    const moderatelyHard = formatter.assembleFinalReport(
      projectData,
      [taskData],
      withScores(
        { implementation_difficulty: 7 },
        synthesisResults.benchmarkScores.reasoning
      )
    );
    const easy = formatter.assembleFinalReport(
      projectData,
      [taskData],
      withScores(
        { implementation_difficulty: 2 },
        synthesisResults.benchmarkScores.reasoning
      )
    );

    expect(veryHard).toContain('Very Difficult');
    expect(moderatelyHard).toContain('Moderately Difficult');
    expect(easy).toContain('Relatively Easy');
  });

  it('renders_factors_evidence_and_concerns_when_present', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(
      projectData,
      [taskData],
      withScores({}, {
        market_viability: {
          score: 8,
          factors: ['Large TAM'],
          evidence: ['Industry report'],
          concerns: ['Regulatory risk'],
        },
      } as SynthesisResults['benchmarkScores']['reasoning'])
    );

    expect(report).toContain('Large TAM');
    expect(report).toContain('Industry report');
    expect(report).toContain('Regulatory risk');
  });

  it('uses_fallback_when_reasoning_entry_is_malformed', () => {
    const formatter = new ReportFormatter();

    const report = formatter.assembleFinalReport(
      projectData,
      [taskData],
      withScores({}, {
        market_viability: null,
      } as unknown as SynthesisResults['benchmarkScores']['reasoning'])
    );

    expect(report).toContain('Reasoning data unavailable');
  });
});
