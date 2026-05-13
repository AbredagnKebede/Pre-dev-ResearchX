/**
 * Type definitions for Integration AI Service
 */

export interface ResearchProjectData {
  id: string;
  title: string;
  description: string;
  industry: string | null;
  targetLocations: string[];
  constraints: string[];
  budgetRange: string | null;
  timelineGoal: string | null;
}

export interface TaskData {
  id: string;
  taskId: string;
  taskName: string;
  assignedAgent: string;
  resultData: Record<string, unknown>;
  markdownReport: string | null;
}

export interface HolisticAnalysisResult {
  gaps: Array<{
    type: 'missing_connection' | 'contradiction' | 'incomplete_info';
    description: string;
    affected_sections: string[];
  }>;
  cross_references: Array<{
    from_section: string;
    to_section: string;
    reason: string;
  }>;
  thematic_connections: Array<{
    theme: string;
    related_sections: string[];
  }>;
  coherence_issues: Array<{
    issue: string;
    severity: 'low' | 'medium' | 'high';
  }>;
}

export interface BenchmarkScoreReasoning {
  score: number;
  factors: string[];
  evidence: string[];
  concerns: string[];
}

export interface SynthesisInputMetadata {
  input_truncated: boolean;
  input_token_estimate: number;
  compacted_token_estimate: number;
  token_budget: number;
  truncation_ratio: number;
  preserved_evidence: boolean;
  severe_truncation: boolean;
}

export interface BenchmarkScoresResponse {
  scores: {
    market_viability: number;
    implementation_difficulty: number;
    competitive_advantage: number;
    financial_feasibility: number;
    overall_success_probability: number;
  };
  reasoning: {
    market_viability: BenchmarkScoreReasoning;
    implementation_difficulty: BenchmarkScoreReasoning;
    competitive_advantage: BenchmarkScoreReasoning;
    financial_feasibility: BenchmarkScoreReasoning;
    overall_success_probability: BenchmarkScoreReasoning;
  };
  metadata?: {
    source: 'llm' | 'fallback';
    degraded_reason?: string;
    input?: SynthesisInputMetadata;
  };
}

export type SynthesisComponentStatus = 'success' | 'fallback' | 'failed';

export interface SynthesisComponentResult<TContent> {
  status: SynthesisComponentStatus;
  content: TContent;
  error_code?: string;
  quality_score: number;
  degraded_reason?: string;
  input?: SynthesisInputMetadata;
}

export interface SynthesisQualityResult {
  status: 'passed' | 'degraded' | 'failed';
  score: number;
  findings: string[];
  pdfAllowed: boolean;
}

export interface SynthesisResults {
  holisticAnalysis: HolisticAnalysisResult;
  executiveSummary: string;
  nextSteps: string;
  benchmarkScores: BenchmarkScoresResponse;
  components?: {
    holisticAnalysis: SynthesisComponentResult<HolisticAnalysisResult>;
    executiveSummary: SynthesisComponentResult<string>;
    nextSteps: SynthesisComponentResult<string>;
  };
  quality?: SynthesisQualityResult;
}

export interface SynthesisReportResult {
  markdownReport: string;
  synthesisResults: SynthesisResults;
}
