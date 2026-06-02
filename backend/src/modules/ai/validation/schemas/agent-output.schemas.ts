import { z } from 'zod';
import { coerceStringArray } from '../coercions';

// ─────────────────────────────────────────────────────────────────────────────
// Step 9 — Strict Zod Migration (Stages 9a + 9b)
//
// Stage 9a (this file): coercion + tightened primitives.
//   - LLMs commonly return numbers as strings ("3.5") or strings as numbers.
//     `coercedNumber` normalises both shapes without throwing so the schema
//     validates real-world output without the agent wrapper having to massage
//     types first.
//   - `nonEmptyString` rejects empty/whitespace strings — catches the silent
//     "I don't know" outputs that v0 accepted as valid because Zod saw a
//     `string`.
//   - `.passthrough()` is intentionally retained for agent outputs because the
//     v1 contract (06_guardrails_validation.md §3) is "strict required fields,
//     forgive extras." Flipping to `.strict()` here would reject every agent
//     that adds a useful but unschematised field (e.g. `provenance`).
//
// Stage 9b (this file): semantic refines via `.superRefine` carrying agent
// invariants that previously lived in per-agent `validateResponse` methods.
// They are evaluated at parse time so the base agent runs schema and rule
// validation in one pass.
// ─────────────────────────────────────────────────────────────────────────────

const TRIM_NUMERIC_DECORATIONS = /[$,\s%]/g;

/**
 * Accept either a number or a string that decorates a number ("$1,200", "45%",
 * "3.5"). Returns the number if coercible, otherwise the original string so
 * downstream `z.union` clauses can decide between numeric / string semantics.
 *
 * Intentionally non-throwing: Stage 9a's job is to NORMALISE not to REJECT —
 * the throw happens in Stage 9c via `LLMSchemaValidationError`.
 */
function coerceNumeric(value: unknown): unknown {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const trimmed = value.replace(TRIM_NUMERIC_DECORATIONS, '');
    if (trimmed === '') return value;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : value;
  }
  return value;
}

/**
 * Numeric-or-string accepting field with coercion. Covers fields like
 * `break_even_months` where the LLM may return `12` or `"12 months"` or
 * `"$50,000"` and we want the canonical type when possible.
 */
const coercedNumberOrString = z.preprocess(
  coerceNumeric,
  z.union([z.number(), z.string()])
);

const coercedNumber = z.preprocess(coerceNumeric, z.number());

const VAGUE_SENTINEL_VALUES = new Set([
  'not available',
  'n/a',
  'unknown',
  'tbd',
  'not specified',
  'analysis completed',
]);

const nonEmptyString = z
  .string()
  .trim()
  .min(1)
  .refine(
    value => !VAGUE_SENTINEL_VALUES.has(value.toLowerCase()),
    'Field must contain specific content, not a vague placeholder.'
  );
// All string-list fields coerce a single prose string (and `null`) into an
// array before validating — see `coerceStringArray`. LLMs on json_object mode
// routinely return one paragraph for a list field; without coercion that is a
// hard contract failure on otherwise-usable output. Every `stringArray` site
// is used with `.default([])`/`.optional()`/bare (never chained with
// `.min`/`.max`), so wrapping in `z.preprocess` is behaviour-preserving for
// well-formed array input and strictly more lenient for the known mistake.
const stringArray = z.preprocess(coerceStringArray, z.array(nonEmptyString));
const stringKeyRecord = z.record(z.string(), z.unknown());

export const EvidenceConfidenceSchema = z.enum(['low', 'medium', 'high']);

export const EvidenceClaimSchema = z.object({
  claim: nonEmptyString,
  confidence: EvidenceConfidenceSchema.optional(),
  evidence_ids: z.array(nonEmptyString).min(1),
});

export const EvidenceSourceRefSchema = z.object({
  id: nonEmptyString,
  title: nonEmptyString.optional(),
  url: z.string().trim().url().optional(),
  publisher: nonEmptyString.optional(),
  retrieved_at: nonEmptyString.optional(),
  source_type: nonEmptyString.optional(),
  credibility_score: coercedNumber.pipe(z.number().min(0).max(1)).optional(),
});

const EvidenceContractBaseSchema = z.object({
  sources: z.array(EvidenceSourceRefSchema).min(1),
  claims: z.array(EvidenceClaimSchema).min(1),
  assumptions: stringArray.default([]),
  limitations: stringArray.default([]),
  data_freshness: nonEmptyString,
  confidence: EvidenceConfidenceSchema,
});

export const EvidenceContractSchema = EvidenceContractBaseSchema.superRefine(
  (value, ctx) => {
    const sourceIds = new Set<string>();

    value.sources.forEach((source, index) => {
      if (sourceIds.has(source.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sources', index, 'id'],
          message: `Duplicate evidence source ID "${source.id}".`,
        });
      }
      sourceIds.add(source.id);

      if (!source.url) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sources', index, 'url'],
          message:
            'Evidence source URL is required when source metadata is available.',
        });
      }

      if (!source.retrieved_at) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sources', index, 'retrieved_at'],
          message:
            'Evidence source retrieved_at is required for current/web sources.',
        });
      }
    });

    value.claims.forEach((claim, claimIndex) => {
      claim.evidence_ids.forEach((evidenceId, evidenceIndex) => {
        if (!sourceIds.has(evidenceId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['claims', claimIndex, 'evidence_ids', evidenceIndex],
            message: `Claim references unknown source ID "${evidenceId}".`,
          });
        }
      });
    });
  }
);

const evidenceFields = {
  claims: EvidenceContractBaseSchema.shape.claims.optional(),
  sources: EvidenceContractBaseSchema.shape.sources.optional(),
  assumptions: EvidenceContractBaseSchema.shape.assumptions.optional(),
  limitations: EvidenceContractBaseSchema.shape.limitations.optional(),
  data_freshness: EvidenceContractBaseSchema.shape.data_freshness.optional(),
  confidence: EvidenceContractBaseSchema.shape.confidence.optional(),
};

const riskEntry = z.object({
  risk: nonEmptyString,
  severity: z.string().optional(),
  mitigation: z.string().optional(),
});

// ─────────────────────────────────────────────────────────────────────────────
// Engineering Agent
// ─────────────────────────────────────────────────────────────────────────────

export const EngineeringOutputSchema = z
  .object({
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
      phases: z
        .array(
          z.object({
            phase: z.string().optional(),
            duration: z.string().optional(),
            deliverables: stringArray.default([]),
          })
        )
        .optional(),
    }),
    team_requirements: z
      .object({
        developers: coercedNumberOrString.optional(),
        designers: coercedNumberOrString.optional(),
        devops: coercedNumberOrString.optional(),
        qa: coercedNumberOrString.optional(),
        skills_required: stringArray.optional(),
      })
      .optional(),
    technical_risks: z.array(riskEntry).optional(),
    architecture_recommendations: z
      .object({
        pattern: z.string().optional(),
        scalability_approach: z.string().optional(),
        security_considerations: stringArray.optional(),
        performance_optimizations: stringArray.optional(),
      })
      .optional(),
    ...evidenceFields,
  })
  .passthrough()
  .superRefine((value, ctx) => {
    // Stage 9b invariant: at least one of the four core stack categories
    // must be populated. v0's loose schema let agents return `tech_stack: {}`
    // which produced empty markdown sections in the report.
    const ts = value.tech_stack;
    const stackPopulated =
      ts.frontend.length +
        ts.backend.length +
        ts.database.length +
        ts.infrastructure.length >
      0;
    if (!stackPopulated) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tech_stack'],
        message:
          'tech_stack must populate at least one of frontend/backend/database/infrastructure',
      });
    }
  });

// ─────────────────────────────────────────────────────────────────────────────
// Finance Agent
// ─────────────────────────────────────────────────────────────────────────────

export const FinanceOutputSchema = z
  .object({
    startup_costs: z.union([
      nonEmptyString,
      z.object({
        total: z.string().optional(),
        initial_investment: z.string().optional(),
        monthly_operating: z.string().optional(),
        breakdown: stringKeyRecord.optional(),
        break_even_months: coercedNumberOrString.optional(),
      }),
    ]),
    revenue_projections: z.object({
      year_1: coercedNumberOrString.optional(),
      year_2: coercedNumberOrString.optional(),
      year_3: coercedNumberOrString.optional(),
      assumptions: stringArray.optional(),
    }),
    funding_options: z
      .array(
        z.object({
          type: nonEmptyString,
          amount_range: z.string().optional(),
          pros: stringArray.default([]),
          cons: stringArray.default([]),
          suitability: z.string().optional(),
        })
      )
      .optional(),
    profitability_timeline: z.string().optional(),
    break_even_analysis: z
      .object({
        break_even_point: z.string().optional(),
        break_even_months: coercedNumberOrString.optional(),
        key_assumptions: stringArray.optional(),
      })
      .optional(),
    ...evidenceFields,
  })
  .passthrough()
  .superRefine((value, ctx) => {
    // Stage 9b invariant: revenue_projections must surface at least one year.
    // v0 produced reports with "Revenue Projections" sections that contained
    // only the heading.
    const r = value.revenue_projections;
    if (!r.year_1 && !r.year_2 && !r.year_3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['revenue_projections'],
        message:
          'revenue_projections must include at least one of year_1/year_2/year_3',
      });
    }
  });

// ─────────────────────────────────────────────────────────────────────────────
// Marketing Agent
// ─────────────────────────────────────────────────────────────────────────────

export const MarketingOutputSchema = z
  .object({
    go_to_market_strategy: z.union([z.string().min(10), stringKeyRecord]),
    marketing_channels: z.array(z.unknown()).min(1),
    messaging_framework: z.union([z.string().min(10), stringKeyRecord]),
    growth_tactics: z.array(z.unknown()).optional(),
    budget_allocation: z.unknown().optional(),
    ...evidenceFields,
  })
  .passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Market Intelligence Agent
// ─────────────────────────────────────────────────────────────────────────────

export const MarketIntelligenceOutputSchema = z
  .object({
    competitors: z
      .array(
        z.object({
          name: nonEmptyString,
          description: z.string().optional(),
          market_position: z.string().optional(),
        })
      )
      .default([]),
    market_size: z
      .union([
        z.string(),
        z.object({
          current: z.string().optional(),
          projected: z.string().optional(),
          cagr: z.string().optional(),
        }),
      ])
      .optional(),
    growth_rate: z.string().optional(),
    market_gaps: stringArray.optional(),
    trends: stringArray.optional(),
    swot_analysis: z
      .object({
        strengths: stringArray.default([]),
        weaknesses: stringArray.default([]),
        opportunities: stringArray.default([]),
        threats: stringArray.default([]),
      })
      .optional(),
    ...evidenceFields,
  })
  .passthrough()
  .superRefine((value, ctx) => {
    // Stage 9b invariant: at least one competitor OR market_size must be
    // present. A market intelligence report with neither is unusable.
    if (value.competitors.length === 0 && !value.market_size) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['competitors'],
        message:
          'market intelligence must surface either competitors or market_size',
      });
    }
  });

// ─────────────────────────────────────────────────────────────────────────────
// Backup Agent (catch-all)
// ─────────────────────────────────────────────────────────────────────────────

const backupFinding = z.union([
  nonEmptyString,
  z.object({
    finding: nonEmptyString,
    significance: nonEmptyString.optional(),
    evidence: nonEmptyString.optional(),
  }),
]);

const backupRecommendation = z.union([
  nonEmptyString,
  z.object({
    recommendation: nonEmptyString,
    rationale: nonEmptyString.optional(),
    priority: z.enum(['high', 'medium', 'low']).optional(),
  }),
]);

const backupInsight = z.union([
  nonEmptyString,
  z.object({
    insight: nonEmptyString,
    implication: nonEmptyString.optional(),
  }),
]);

export const BackupOutputSchema = z
  .object({
    analysis_summary: nonEmptyString,
    key_findings: z.array(backupFinding).default([]),
    recommendations: z.array(backupRecommendation).default([]),
    insights: z.array(backupInsight).optional(),
    additional_data: z.unknown().optional(),
    ...evidenceFields,
  })
  .passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// OSINT Agent
// ─────────────────────────────────────────────────────────────────────────────

export const OsintOutputSchema = z
  .object({
    ip_analysis: z.union([nonEmptyString, stringKeyRecord]),
    funding_opportunities: z.array(z.unknown()).optional(),
    hiring_signals: z.unknown().optional(),
    sentiment_analysis: z.unknown().optional(),
    competitive_intelligence: z.unknown().optional(),
    ...evidenceFields,
  })
  .passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Risk Analysis Agent
// ─────────────────────────────────────────────────────────────────────────────

const riskMatrixEntry = z.object({
  risk: nonEmptyString,
  likelihood: z.string().optional(),
  impact: z.string().optional(),
});

export const RiskAnalysisOutputSchema = z
  .object({
    identified_risks: z.array(riskEntry).min(1),
    risk_probability: z.union([z.string(), stringKeyRecord]),
    mitigation_strategies: z.array(z.unknown()).optional(),
    contingency_plans: z.array(z.unknown()).optional(),
    risk_matrix: z
      .object({
        description: z.string().optional(),
        high_priority: z.array(riskMatrixEntry).optional(),
        medium_priority: z.array(riskMatrixEntry).optional(),
        low_priority: z.array(riskMatrixEntry).optional(),
      })
      .optional(),
    ...evidenceFields,
  })
  .passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Consumer Psychology Agent
// ─────────────────────────────────────────────────────────────────────────────

export const ConsumerPsychologyOutputSchema = z
  .object({
    target_audience: z.union([nonEmptyString, stringKeyRecord]),
    pain_points: z.array(z.unknown()).min(1),
    psychographics: z.union([nonEmptyString, stringKeyRecord]),
    behavior_patterns: z.array(z.unknown()).optional(),
    user_personas: z.array(z.unknown()).optional(),
    ...evidenceFields,
  })
  .passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// Legal Policy Agent
// ─────────────────────────────────────────────────────────────────────────────

export const LegalPolicyOutputSchema = z
  .object({
    regulatory_requirements: z.array(z.unknown()).min(1),
    compliance_checklist: z.array(z.unknown()).min(1),
    legal_risks: z.array(z.unknown()).optional(),
    permits_licenses: z.array(z.unknown()).optional(),
    data_privacy_requirements: z.array(z.unknown()).optional(),
    ...evidenceFields,
  })
  .passthrough();

// ─────────────────────────────────────────────────────────────────────────────
// PM AI Task Decomposition
//
// Step 11 (Coverage Tags) requires `coverage_tags` per task as a closed enum.
// The field is optional in the schema so flag-OFF behaviour stays compatible
// with v0 outputs; the project-manager-ai.service enforces presence when
// `RESILIENCE_V1_COVERAGE` is ON.
// ─────────────────────────────────────────────────────────────────────────────

export const COVERAGE_TAGS = [
  'market',
  'tech',
  'regulatory',
  'gtm',
  'financial',
  'consumer',
  'risk',
  'osint',
] as const;
export type CoverageTag = (typeof COVERAGE_TAGS)[number];

export const CoverageTagSchema = z.enum(COVERAGE_TAGS);

export const TaskDecompositionSchema = z.object({
  tasks: z
    .array(
      z.object({
        task_id: z.string().optional(),
        task_name: nonEmptyString,
        assigned_agent: nonEmptyString,
        coverage_tags: z.array(CoverageTagSchema).optional(),
        metadata: z
          .object({
            estimated_time_minutes: coercedNumber.optional(),
            complexity: z.enum(['simple', 'moderate', 'complex']).optional(),
            priority: z.enum(['high', 'medium', 'low']).optional(),
            dependencies: stringArray.optional(),
            success_criteria: z.string().optional(),
          })
          .optional(),
      })
    )
    .min(2)
    .max(12),
  dependencies: z
    .array(
      z.object({
        task_id: z.string(),
        depends_on: stringArray,
      })
    )
    .optional(),
  estimated_total_time_minutes: coercedNumber.optional(),
  execution_order: stringArray.optional(),
});

// ─────────────────────────────────────────────────────────────────────────────
// Integration AI / Synthesis types
// ─────────────────────────────────────────────────────────────────────────────

export const HolisticAnalysisSchema = z.object({
  gaps: z
    .array(
      z.object({
        type: z.string().optional(),
        description: z.string().optional(),
        affected_sections: stringArray.optional(),
      })
    )
    .default([]),
  cross_references: z.array(z.unknown()).default([]),
  thematic_connections: z.array(z.unknown()).default([]),
  coherence_issues: z
    .array(
      z.object({
        severity: z.string().optional(),
        description: z.string().optional(),
      })
    )
    .default([]),
});

const benchmarkReasoningEntry = z.object({
  score: coercedNumber.pipe(z.number().min(0).max(10)),
  factors: stringArray.default([]),
  evidence: stringArray.default([]),
  concerns: stringArray.default([]),
});

const benchmarkScore = coercedNumber.pipe(z.number().min(0).max(10));

export const BenchmarkScoresSchema = z.object({
  scores: z.object({
    market_viability: benchmarkScore,
    implementation_difficulty: benchmarkScore,
    competitive_advantage: benchmarkScore,
    financial_feasibility: benchmarkScore,
    overall_success_probability: benchmarkScore,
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
  engineering_ai: EngineeringOutputSchema,
  finance_ai: FinanceOutputSchema,
  marketing_ai: MarketingOutputSchema,
  market_intelligence_ai: MarketIntelligenceOutputSchema,
  backup_agent: BackupOutputSchema,
  osint_ai: OsintOutputSchema,
  risk_analysis_ai: RiskAnalysisOutputSchema,
  consumer_psychology_ai: ConsumerPsychologyOutputSchema,
  legal_policy_ai: LegalPolicyOutputSchema,
  engineering_agent: EngineeringOutputSchema,
  finance_agent: FinanceOutputSchema,
  marketing_agent: MarketingOutputSchema,
  market_intelligence_agent: MarketIntelligenceOutputSchema,
  osint_agent: OsintOutputSchema,
  risk_analysis_agent: RiskAnalysisOutputSchema,
  consumer_psychology_agent: ConsumerPsychologyOutputSchema,
  legal_policy_agent: LegalPolicyOutputSchema,
};
