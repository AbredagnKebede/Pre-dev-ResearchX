import { z } from 'zod';

// ─────────────────────────────────────────────────────────────────────────────
// Shared primitives reused across agent schemas
// ─────────────────────────────────────────────────────────────────────────────

const nonEmptyString = z.string().min(1);
const stringArray = z.array(z.string());
const riskEntry = z.object({
  risk: nonEmptyString,
  severity: z.string().optional(),
  mitigation: z.string().optional(),
});

// ─────────────────────────────────────────────────────────────────────────────
// Engineering Agent
// ─────────────────────────────────────────────────────────────────────────────

export const EngineeringOutputSchema = z.object({
  tech_stack: z.object({
    frontend: stringArray.default([]),
    backend: stringArray.default([]),
    database: stringArray.default([]),
    infrastructure: stringArray.default([]),
    devops: stringArray.optional(),
    third_party_services: stringArray.optional(),
  }),
  development_timeline: z.object({
    mvp: z.string().optional(),
    full_product: z.string().optional(),
    phases: z.array(z.object({
      phase: z.string().optional(),
      duration: z.string().optional(),
      deliverables: stringArray.default([]),
    })).optional(),
  }),
  team_requirements: z.object({
    developers: z.union([z.number(), z.string()]).optional(),
    designers: z.union([z.number(), z.string()]).optional(),
    devops: z.union([z.number(), z.string()]).optional(),
    qa: z.union([z.number(), z.string()]).optional(),
    skills_required: stringArray.optional(),
  }).optional(),
  technical_risks: z.array(riskEntry).optional(),
  architecture_recommendations: z.object({
    pattern: z.string().optional(),
    scalability_approach: z.string().optional(),
    security_considerations: stringArray.optional(),
    performance_optimizations: stringArray.optional(),
  }).optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Finance Agent
// ─────────────────────────────────────────────────────────────────────────────

export const FinanceOutputSchema = z.object({
  startup_costs: z.union([
    z.string(),
    z.object({
      total: z.string().optional(),
      breakdown: z.record(z.string(), z.unknown()).optional(),
      break_even_months: z.union([z.number(), z.string()]).optional(),
    }),
  ]),
  revenue_projections: z.object({
    year_1: z.union([z.string(), z.number()]).optional(),
    year_2: z.union([z.string(), z.number()]).optional(),
    year_3: z.union([z.string(), z.number()]).optional(),
    assumptions: stringArray.optional(),
  }),
  funding_options: z.array(z.object({
    type: z.string(),
    amount_range: z.string().optional(),
    pros: stringArray.default([]),
    cons: stringArray.default([]),
    suitability: z.string().optional(),
  })).optional(),
  profitability_timeline: z.string().optional(),
  break_even_analysis: z.object({
    break_even_point: z.string().optional(),
    break_even_months: z.union([z.number(), z.string()]).optional(),
    key_assumptions: stringArray.optional(),
  }).optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Marketing Agent
// ─────────────────────────────────────────────────────────────────────────────

export const MarketingOutputSchema = z.object({
  go_to_market_strategy: z.union([z.string().min(10), z.record(z.unknown())]),
  marketing_channels: z.array(z.unknown()).min(1),
  messaging_framework: z.union([z.string().min(10), z.record(z.unknown())]),
  growth_tactics: z.array(z.unknown()).optional(),
  budget_allocation: z.unknown().optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Market Intelligence Agent
// ─────────────────────────────────────────────────────────────────────────────

export const MarketIntelligenceOutputSchema = z.object({
  competitors: z.array(z.object({
    name: z.string(),
    description: z.string().optional(),
    market_position: z.string().optional(),
  })).default([]),
  market_size: z.union([z.string(), z.object({
    current: z.string().optional(),
    projected: z.string().optional(),
    cagr: z.string().optional(),
  })]).optional(),
  growth_rate: z.string().optional(),
  market_gaps: stringArray.optional(),
  trends: stringArray.optional(),
  swot_analysis: z.object({
    strengths: stringArray.default([]),
    weaknesses: stringArray.default([]),
    opportunities: stringArray.default([]),
    threats: stringArray.default([]),
  }).optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Backup Agent (catch-all)
// ─────────────────────────────────────────────────────────────────────────────

export const BackupOutputSchema = z.object({
  analysis_summary: z.string().min(1),
  key_findings: stringArray.default([]),
  recommendations: stringArray.default([]),
  insights: stringArray.optional(),
  additional_data: z.unknown().optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// OSINT Agent
// ─────────────────────────────────────────────────────────────────────────────

export const OsintOutputSchema = z.object({
  ip_analysis: z.union([z.string().min(1), z.record(z.unknown())]),
  funding_opportunities: z.array(z.unknown()).optional(),
  hiring_signals: z.unknown().optional(),
  sentiment_analysis: z.unknown().optional(),
  competitive_intelligence: z.unknown().optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Risk Analysis Agent
// ─────────────────────────────────────────────────────────────────────────────

const riskMatrixEntry = z.object({
  risk: z.string(),
  likelihood: z.string().optional(),
  impact: z.string().optional(),
});

export const RiskAnalysisOutputSchema = z.object({
  identified_risks: z.array(riskEntry).min(1),
  risk_probability: z.union([z.string(), z.record(z.unknown())]),
  mitigation_strategies: z.array(z.unknown()).optional(),
  contingency_plans: z.array(z.unknown()).optional(),
  risk_matrix: z.object({
    description: z.string().optional(),
    high_priority: z.array(riskMatrixEntry).optional(),
    medium_priority: z.array(riskMatrixEntry).optional(),
    low_priority: z.array(riskMatrixEntry).optional(),
  }).optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Consumer Psychology Agent
// ─────────────────────────────────────────────────────────────────────────────

export const ConsumerPsychologyOutputSchema = z.object({
  target_audience: z.union([z.string().min(1), z.record(z.unknown())]),
  pain_points: z.array(z.unknown()).min(1),
  psychographics: z.union([z.string().min(1), z.record(z.unknown())]),
  behavior_patterns: z.array(z.unknown()).optional(),
  user_personas: z.array(z.unknown()).optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Legal Policy Agent
// ─────────────────────────────────────────────────────────────────────────────

export const LegalPolicyOutputSchema = z.object({
  regulatory_requirements: z.array(z.unknown()).min(1),
  compliance_checklist: z.array(z.unknown()).min(1),
  legal_risks: z.array(z.unknown()).optional(),
  permits_licenses: z.array(z.unknown()).optional(),
  data_privacy_requirements: z.array(z.unknown()).optional(),
}).passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// PM AI Task Decomposition
// ─────────────────────────────────────────────────────────────────────────────

export const TaskDecompositionSchema = z.object({
  tasks: z.array(z.object({
    task_id: z.string().optional(),
    task_name: nonEmptyString,
    assigned_agent: nonEmptyString,
    metadata: z.object({
      estimated_time_minutes: z.number().optional(),
      complexity: z.enum(['simple', 'moderate', 'complex']).optional(),
      priority: z.enum(['high', 'medium', 'low']).optional(),
      dependencies: stringArray.optional(),
      success_criteria: z.string().optional(),
    }).optional(),
  })).min(2).max(12),
  dependencies: z.array(z.object({
    task_id: z.string(),
    depends_on: stringArray,
  })).optional(),
  estimated_total_time_minutes: z.number().optional(),
  execution_order: stringArray.optional(),
});

// ─────────────────────────────────────────────────────────────────────────────
// Integration AI / Synthesis types
// ─────────────────────────────────────────────────────────────────────────────

export const HolisticAnalysisSchema = z.object({
  gaps: z.array(z.object({
    type: z.string().optional(),
    description: z.string().optional(),
    affected_sections: stringArray.optional(),
  })).default([]),
  cross_references: z.array(z.unknown()).default([]),
  thematic_connections: z.array(z.unknown()).default([]),
  coherence_issues: z.array(z.object({
    severity: z.string().optional(),
    description: z.string().optional(),
  })).default([]),
});

const benchmarkReasoningEntry = z.object({
  score: z.number().min(0).max(10),
  factors: stringArray.default([]),
  evidence: stringArray.default([]),
  concerns: stringArray.default([]),
});

export const BenchmarkScoresSchema = z.object({
  scores: z.object({
    market_viability: z.number().min(0).max(10),
    implementation_difficulty: z.number().min(0).max(10),
    competitive_advantage: z.number().min(0).max(10),
    financial_feasibility: z.number().min(0).max(10),
    overall_success_probability: z.number().min(0).max(10),
  }),
  reasoning: z.object({
    market_viability: benchmarkReasoningEntry,
    implementation_difficulty: benchmarkReasoningEntry,
    competitive_advantage: benchmarkReasoningEntry,
    financial_feasibility: benchmarkReasoningEntry,
    overall_success_probability: benchmarkReasoningEntry,
  }),
});

// ─────────────────────────────────────────────────────────────────────────────
// Agent ID → Schema registry (for runtime lookups)
// ─────────────────────────────────────────────────────────────────────────────

export const AGENT_OUTPUT_SCHEMAS: Record<string, z.ZodSchema> = {
  engineering_agent: EngineeringOutputSchema,
  finance_agent: FinanceOutputSchema,
  marketing_agent: MarketingOutputSchema,
  market_intelligence_agent: MarketIntelligenceOutputSchema,
  backup_agent: BackupOutputSchema,
  osint_agent: OsintOutputSchema,
  risk_analysis_agent: RiskAnalysisOutputSchema,
  consumer_psychology_agent: ConsumerPsychologyOutputSchema,
  legal_policy_agent: LegalPolicyOutputSchema,
};
