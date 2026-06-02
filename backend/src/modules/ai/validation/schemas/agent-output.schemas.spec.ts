import {
  EngineeringOutputSchema,
  FinanceOutputSchema,
  MarketingOutputSchema,
  MarketIntelligenceOutputSchema,
  BackupOutputSchema,
  OsintOutputSchema,
  RiskAnalysisOutputSchema,
  ConsumerPsychologyOutputSchema,
  LegalPolicyOutputSchema,
  TaskDecompositionSchema,
  HolisticAnalysisSchema,
  BenchmarkScoresSchema,
  AGENT_OUTPUT_SCHEMAS,
  EvidenceContractSchema,
} from './agent-output.schemas';

describe('EvidenceContractSchema', () => {
  const validContract = {
    sources: [
      {
        id: 'src-1',
        title: 'Market report',
        url: 'https://example.com/report',
        publisher: 'example.com',
        retrieved_at: '2026-05-08T00:00:00.000Z',
      },
    ],
    claims: [
      {
        claim: 'Demand is increasing in the target market.',
        confidence: 'medium' as const,
        evidence_ids: ['src-1'],
      },
    ],
    assumptions: ['Pricing remains within the stated range.'],
    limitations: ['Only public web sources were available.'],
    data_freshness: 'Sources retrieved on 2026-05-08.',
    confidence: 'medium' as const,
  };

  it('accepts a complete evidence-backed source and claim mapping', () => {
    expect(EvidenceContractSchema.parse(validContract)).toMatchObject(
      validContract
    );
  });

  it('rejects a source without URL metadata', () => {
    expect(() =>
      EvidenceContractSchema.parse({
        ...validContract,
        sources: [{ ...validContract.sources[0], url: undefined }],
      })
    ).toThrow(/URL is required/);
  });

  it('rejects a source without retrieved_at metadata', () => {
    expect(() =>
      EvidenceContractSchema.parse({
        ...validContract,
        sources: [{ ...validContract.sources[0], retrieved_at: undefined }],
      })
    ).toThrow(/retrieved_at is required/);
  });

  it('rejects claim evidence IDs that do not exist in sources', () => {
    expect(() =>
      EvidenceContractSchema.parse({
        ...validContract,
        claims: [{ ...validContract.claims[0], evidence_ids: ['missing'] }],
      })
    ).toThrow(/unknown source ID/);
  });

  it('keeps unsupported statements in assumptions instead of claims', () => {
    const result = EvidenceContractSchema.parse({
      ...validContract,
      claims: [{ ...validContract.claims[0], evidence_ids: ['src-1'] }],
      assumptions: ['The team can hire two senior engineers in Q1.'],
    });

    expect(result.assumptions).toContain(
      'The team can hire two senior engineers in Q1.'
    );
  });

  it('rejects duplicate evidence source IDs', () => {
    expect(() =>
      EvidenceContractSchema.parse({
        ...validContract,
        sources: [
          validContract.sources[0],
          {
            ...validContract.sources[0],
            title: 'Duplicate id different title',
          },
        ],
      })
    ).toThrow(/Duplicate evidence source ID/);
  });

  it('coerces limitations from a prose string to a string array', () => {
    const result = EvidenceContractSchema.parse({
      ...validContract,
      limitations:
        'Only public regulatory filings were available; market estimates are approximate.',
    });

    expect(result.limitations).toEqual([
      'Only public regulatory filings were available; market estimates are approximate.',
    ]);
  });

  it('coerces assumptions from a prose string to a string array', () => {
    const result = EvidenceContractSchema.parse({
      ...validContract,
      assumptions: 'Pricing remains stable through the forecast period.',
    });

    expect(result.assumptions).toEqual([
      'Pricing remains stable through the forecast period.',
    ]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// EngineeringOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('EngineeringOutputSchema', () => {
  const minValid = {
    tech_stack: {
      frontend: ['React'],
      backend: ['NestJS'],
      database: ['PostgreSQL'],
      infrastructure: ['AWS'],
    },
    development_timeline: {},
  };

  it('accepts minimal valid input', () => {
    const result = EngineeringOutputSchema.parse(minValid);
    expect(result).toMatchObject(minValid);
  });

  it('accepts full input with all optional fields', () => {
    const full = {
      ...minValid,
      team_requirements: {
        developers: 3,
        designers: 1,
        skills_required: ['TypeScript'],
      },
      technical_risks: [{ risk: 'Scalability', severity: 'high' }],
      architecture_recommendations: {
        pattern: 'microservices',
        scalability_approach: 'horizontal',
      },
    };
    const result = EngineeringOutputSchema.parse(full);
    expect(result).toMatchObject(full);
  });

  it('rejects missing tech_stack', () => {
    expect(() =>
      EngineeringOutputSchema.parse({ development_timeline: {} })
    ).toThrow();
  });

  it('rejects missing development_timeline', () => {
    expect(() =>
      EngineeringOutputSchema.parse({ tech_stack: minValid.tech_stack })
    ).toThrow();
  });

  it('passes through extra fields via .passthrough()', () => {
    const withExtra = { ...minValid, custom_field: 'extra' };
    const result = EngineeringOutputSchema.parse(withExtra);
    expect(result).toHaveProperty('custom_field', 'extra');
  });

  it('applies default empty arrays for tech_stack sub-fields when at least one is populated', () => {
    // Stage 9b refine: at least one stack category must be populated. The
    // defaults still apply to the categories the LLM omitted.
    const sparse = {
      tech_stack: { frontend: ['React'] },
      development_timeline: {},
    };
    const result = EngineeringOutputSchema.parse(sparse);
    expect(result.tech_stack.frontend).toEqual(['React']);
    expect(result.tech_stack.backend).toEqual([]);
    expect(result.tech_stack.database).toEqual([]);
    expect(result.tech_stack.infrastructure).toEqual([]);
  });

  it('rejects empty tech_stack via Stage 9b refine', () => {
    // v0 silently accepted this; Stage 9b catches it because the resulting
    // markdown report would have an empty "Recommended Tech Stack" section.
    expect(() =>
      EngineeringOutputSchema.parse({
        tech_stack: {},
        development_timeline: {},
      })
    ).toThrow(/at least one of frontend\/backend\/database\/infrastructure/);
  });

  it('coerces team_requirements numeric fields from strings', () => {
    // Stage 9a coercion: LLMs often return "3" instead of 3.
    const result = EngineeringOutputSchema.parse({
      tech_stack: { frontend: ['React'] },
      development_timeline: {},
      team_requirements: { developers: '3', designers: '1' },
    });
    expect(result.team_requirements?.developers).toBe(3);
    expect(result.team_requirements?.designers).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// FinanceOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('FinanceOutputSchema', () => {
  const minValid = {
    startup_costs: '$50,000',
    revenue_projections: { year_1: '$100k' },
  };

  it('accepts minimal valid input with string startup_costs', () => {
    const result = FinanceOutputSchema.parse(minValid);
    expect(result).toMatchObject(minValid);
  });

  it('accepts startup_costs as object', () => {
    const input = {
      startup_costs: {
        total: '$100k',
        breakdown: { engineering: '$60k', marketing: '$40k' },
      },
      revenue_projections: { year_1: '$200k' },
    };
    const result = FinanceOutputSchema.parse(input);
    expect(result.startup_costs).toEqual(input.startup_costs);
  });

  it('accepts full input with funding_options and break_even_analysis', () => {
    const full = {
      ...minValid,
      funding_options: [{ type: 'VC', amount_range: '$1M-$5M' }],
      profitability_timeline: '18 months',
      break_even_analysis: { break_even_point: '12 months' },
    };
    const result = FinanceOutputSchema.parse(full);
    expect(result).toMatchObject(full);
  });

  it('rejects missing startup_costs', () => {
    expect(() =>
      FinanceOutputSchema.parse({ revenue_projections: { year_1: '$1' } })
    ).toThrow();
  });

  it('rejects missing revenue_projections', () => {
    expect(() => FinanceOutputSchema.parse({ startup_costs: '$0' })).toThrow();
  });

  it('rejects empty revenue_projections via Stage 9b refine', () => {
    // v0 produced reports with empty "Revenue Projections" sections; Stage 9b
    // rejects so the BullMQ retry loop can sample a valid output.
    expect(() =>
      FinanceOutputSchema.parse({
        startup_costs: '$0',
        revenue_projections: {},
      })
    ).toThrow(/at least one of year_1\/year_2\/year_3/);
  });

  it('coerces break_even_months from string to number when possible', () => {
    const result = FinanceOutputSchema.parse({
      startup_costs: { break_even_months: '12' },
      revenue_projections: { year_1: '$1' },
    });
    const sc = result.startup_costs as { break_even_months: number | string };
    expect(sc.break_even_months).toBe(12);
  });

  it('leaves a non-numeric string break_even_months untouched', () => {
    const result = FinanceOutputSchema.parse({
      startup_costs: { break_even_months: 'unknown' },
      revenue_projections: { year_1: '$1' },
    });
    const sc = result.startup_costs as { break_even_months: number | string };
    expect(sc.break_even_months).toBe('unknown');
  });

  it('leaves a decoration-only string break_even_months untouched (empty after trim)', () => {
    const result = FinanceOutputSchema.parse({
      startup_costs: { break_even_months: '$' },
      revenue_projections: { year_1: '$1' },
    });
    const sc = result.startup_costs as { break_even_months: number | string };
    expect(sc.break_even_months).toBe('$');
  });

  it('passes through extra fields', () => {
    const result = FinanceOutputSchema.parse({ ...minValid, notes: 'test' });
    expect(result).toHaveProperty('notes', 'test');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// MarketingOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('MarketingOutputSchema', () => {
  const minValid = {
    go_to_market_strategy: 'Launch through social media and partnerships',
    marketing_channels: ['Social Media'],
    messaging_framework: 'Focus on value proposition for SMBs',
  };

  it('accepts minimal valid input', () => {
    const result = MarketingOutputSchema.parse(minValid);
    expect(result).toMatchObject(minValid);
  });

  it('accepts go_to_market_strategy as object', () => {
    const input = {
      ...minValid,
      go_to_market_strategy: { phase1: 'beta', phase2: 'launch' },
    };
    expect(MarketingOutputSchema.parse(input)).toMatchObject(input);
  });

  it('rejects empty marketing_channels array', () => {
    expect(() =>
      MarketingOutputSchema.parse({ ...minValid, marketing_channels: [] })
    ).toThrow();
  });

  it('rejects go_to_market_strategy shorter than 10 chars', () => {
    expect(() =>
      MarketingOutputSchema.parse({
        ...minValid,
        go_to_market_strategy: 'short',
      })
    ).toThrow();
  });

  it('passes through extra fields', () => {
    const result = MarketingOutputSchema.parse({ ...minValid, extra: true });
    expect(result).toHaveProperty('extra', true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// MarketIntelligenceOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('MarketIntelligenceOutputSchema', () => {
  it('rejects empty object via Stage 9b refine (no competitors AND no market_size)', () => {
    // Stage 9b: a market intelligence report with neither competitors nor a
    // market_size figure is unusable downstream — refine catches it so the
    // task is retried instead of silently passed.
    expect(() => MarketIntelligenceOutputSchema.parse({})).toThrow(
      /either competitors or market_size/
    );
  });

  it('accepts when only market_size is set (refine satisfied)', () => {
    const result = MarketIntelligenceOutputSchema.parse({ market_size: '$1B' });
    expect(result.competitors).toEqual([]);
  });

  it('accepts full input with competitors and optional fields', () => {
    const full = {
      competitors: [{ name: 'Acme', market_position: 'leader' }],
      market_size: { current: '$1B', projected: '$3B' },
      growth_rate: '15%',
      market_gaps: ['underserved SMBs'],
      trends: ['AI adoption'],
      swot_analysis: {
        strengths: ['tech'],
        weaknesses: [],
        opportunities: ['expansion'],
        threats: ['regulation'],
      },
    };
    const result = MarketIntelligenceOutputSchema.parse(full);
    expect(result).toMatchObject(full);
  });

  it('accepts market_size as string', () => {
    const result = MarketIntelligenceOutputSchema.parse({
      market_size: '$500M annually',
    });
    expect(result).toHaveProperty('market_size', '$500M annually');
  });

  it('passes through extra fields', () => {
    // Provide market_size to satisfy the Stage 9b refine, then assert
    // .passthrough() preserves the unrelated `bonus` field.
    const result = MarketIntelligenceOutputSchema.parse({
      market_size: '$1B',
      bonus: 'data',
    });
    expect(result).toHaveProperty('bonus', 'data');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// BackupOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('BackupOutputSchema', () => {
  const minValid = { analysis_summary: 'Summary of findings.' };

  it('accepts minimal valid input and applies array defaults', () => {
    const result = BackupOutputSchema.parse(minValid);
    expect(result.analysis_summary).toBe('Summary of findings.');
    expect(result.key_findings).toEqual([]);
    expect(result.recommendations).toEqual([]);
  });

  it('accepts full input with optional fields', () => {
    const full = {
      analysis_summary: 'Detailed summary',
      key_findings: ['finding 1'],
      recommendations: ['rec 1'],
      insights: ['insight 1'],
      additional_data: { raw: true },
    };
    expect(BackupOutputSchema.parse(full)).toMatchObject(full);
  });

  it('rejects empty analysis_summary', () => {
    expect(() => BackupOutputSchema.parse({ analysis_summary: '' })).toThrow();
  });

  it('rejects missing analysis_summary', () => {
    expect(() => BackupOutputSchema.parse({})).toThrow();
  });

  it('passes through extra fields', () => {
    const result = BackupOutputSchema.parse({ ...minValid, extra: 42 });
    expect(result).toHaveProperty('extra', 42);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// OsintOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('OsintOutputSchema', () => {
  it('accepts ip_analysis as string', () => {
    const result = OsintOutputSchema.parse({
      ip_analysis: 'Analysis of IP landscape',
    });
    expect(result.ip_analysis).toBe('Analysis of IP landscape');
  });

  it('accepts ip_analysis as object', () => {
    const input = { ip_analysis: { patents: 5, trademarks: 2 } };
    const result = OsintOutputSchema.parse(input);
    expect(result.ip_analysis).toEqual({ patents: 5, trademarks: 2 });
  });

  it('rejects missing ip_analysis', () => {
    expect(() => OsintOutputSchema.parse({})).toThrow();
  });

  it('rejects empty string ip_analysis', () => {
    expect(() => OsintOutputSchema.parse({ ip_analysis: '' })).toThrow();
  });

  it('passes through extra fields', () => {
    const result = OsintOutputSchema.parse({
      ip_analysis: 'Valid',
      custom: 'field',
    });
    expect(result).toHaveProperty('custom', 'field');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// RiskAnalysisOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('RiskAnalysisOutputSchema', () => {
  const minValid = {
    identified_risks: [{ risk: 'Market downturn' }],
    risk_probability: 'medium',
  };

  it('accepts minimal valid input', () => {
    const result = RiskAnalysisOutputSchema.parse(minValid);
    expect(result).toMatchObject(minValid);
  });

  it('accepts risk_probability as object', () => {
    const input = {
      ...minValid,
      risk_probability: { low: 0.2, medium: 0.5, high: 0.3 },
    };
    expect(RiskAnalysisOutputSchema.parse(input)).toMatchObject(input);
  });

  it('rejects empty identified_risks array', () => {
    expect(() =>
      RiskAnalysisOutputSchema.parse({
        identified_risks: [],
        risk_probability: 'low',
      })
    ).toThrow();
  });

  it('rejects risk entry without required risk field', () => {
    expect(() =>
      RiskAnalysisOutputSchema.parse({
        identified_risks: [{ severity: 'high' }],
        risk_probability: 'low',
      })
    ).toThrow();
  });

  it('passes through extra fields', () => {
    const result = RiskAnalysisOutputSchema.parse({
      ...minValid,
      source: 'AI',
    });
    expect(result).toHaveProperty('source', 'AI');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ConsumerPsychologyOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('ConsumerPsychologyOutputSchema', () => {
  const minValid = {
    target_audience: 'Millennials aged 25-35',
    pain_points: ['Cost of living'],
    psychographics: 'Value-driven, tech-savvy consumers',
  };

  it('accepts minimal valid input', () => {
    expect(ConsumerPsychologyOutputSchema.parse(minValid)).toMatchObject(
      minValid
    );
  });

  it('accepts target_audience and psychographics as objects', () => {
    const input = {
      target_audience: { primary: 'Gen Z', secondary: 'Millennials' },
      pain_points: ['convenience'],
      psychographics: { values: ['sustainability'], lifestyle: 'urban' },
    };
    expect(ConsumerPsychologyOutputSchema.parse(input)).toMatchObject(input);
  });

  it('rejects empty pain_points array', () => {
    expect(() =>
      ConsumerPsychologyOutputSchema.parse({ ...minValid, pain_points: [] })
    ).toThrow();
  });

  it('rejects missing target_audience', () => {
    expect(() =>
      ConsumerPsychologyOutputSchema.parse({
        pain_points: ['x'],
        psychographics: 'some description here',
      })
    ).toThrow();
  });

  it('passes through extra fields', () => {
    const result = ConsumerPsychologyOutputSchema.parse({
      ...minValid,
      methodology: 'survey',
    });
    expect(result).toHaveProperty('methodology', 'survey');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// LegalPolicyOutputSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('LegalPolicyOutputSchema', () => {
  const minValid = {
    regulatory_requirements: ['GDPR compliance'],
    compliance_checklist: ['Data encryption audit'],
  };

  it('accepts minimal valid input', () => {
    expect(LegalPolicyOutputSchema.parse(minValid)).toMatchObject(minValid);
  });

  it('accepts full input with optional fields', () => {
    const full = {
      ...minValid,
      legal_risks: ['Patent infringement'],
      permits_licenses: ['Business license'],
      data_privacy_requirements: ['CCPA'],
    };
    expect(LegalPolicyOutputSchema.parse(full)).toMatchObject(full);
  });

  it('rejects empty regulatory_requirements', () => {
    expect(() =>
      LegalPolicyOutputSchema.parse({
        regulatory_requirements: [],
        compliance_checklist: ['item'],
      })
    ).toThrow();
  });

  it('rejects empty compliance_checklist', () => {
    expect(() =>
      LegalPolicyOutputSchema.parse({
        regulatory_requirements: ['item'],
        compliance_checklist: [],
      })
    ).toThrow();
  });

  it('passes through extra fields', () => {
    const result = LegalPolicyOutputSchema.parse({
      ...minValid,
      jurisdiction: 'US',
    });
    expect(result).toHaveProperty('jurisdiction', 'US');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// TaskDecompositionSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('TaskDecompositionSchema', () => {
  const makeTask = (name: string, agent: string) => ({
    task_name: name,
    assigned_agent: agent,
  });

  const minValid = {
    tasks: [
      makeTask('Research market', 'market_intelligence_agent'),
      makeTask('Analyze finances', 'finance_agent'),
    ],
  };

  it('accepts minimal valid input with 2 tasks', () => {
    const result = TaskDecompositionSchema.parse(minValid);
    expect(result.tasks).toHaveLength(2);
  });

  it('accepts exactly 12 tasks (max boundary)', () => {
    const tasks = Array.from({ length: 12 }, (_, i) =>
      makeTask(`task_${i}`, 'engineering_agent')
    );
    const result = TaskDecompositionSchema.parse({ tasks });
    expect(result.tasks).toHaveLength(12);
  });

  it('accepts tasks with full metadata', () => {
    const input = {
      tasks: [
        {
          task_id: 't1',
          task_name: 'Design system',
          assigned_agent: 'engineering_agent',
          metadata: {
            estimated_time_minutes: 60,
            complexity: 'complex' as const,
            priority: 'high' as const,
            dependencies: [],
            success_criteria: 'Architecture doc produced',
          },
        },
        makeTask('Review', 'backup_agent'),
      ],
      dependencies: [{ task_id: 't2', depends_on: ['t1'] }],
      estimated_total_time_minutes: 120,
      execution_order: ['t1', 't2'],
    };
    expect(TaskDecompositionSchema.parse(input)).toMatchObject(input);
  });

  it('rejects fewer than 2 tasks', () => {
    expect(() =>
      TaskDecompositionSchema.parse({
        tasks: [makeTask('solo', 'backup_agent')],
      })
    ).toThrow();
  });

  it('rejects more than 12 tasks', () => {
    const tasks = Array.from({ length: 13 }, (_, i) =>
      makeTask(`task_${i}`, 'backup_agent')
    );
    expect(() => TaskDecompositionSchema.parse({ tasks })).toThrow();
  });

  it('rejects task with empty task_name', () => {
    expect(() =>
      TaskDecompositionSchema.parse({
        tasks: [
          makeTask('', 'engineering_agent'),
          makeTask('valid', 'backup_agent'),
        ],
      })
    ).toThrow();
  });

  it('rejects task with empty assigned_agent', () => {
    expect(() =>
      TaskDecompositionSchema.parse({
        tasks: [makeTask('valid', ''), makeTask('also valid', 'backup_agent')],
      })
    ).toThrow();
  });

  it('accepts coverage_tags from the closed enum (Step 11)', () => {
    const result = TaskDecompositionSchema.parse({
      tasks: [
        {
          ...makeTask('Market scan', 'market_intelligence_agent'),
          coverage_tags: ['market', 'osint'],
        },
        {
          ...makeTask('Cost model', 'finance_agent'),
          coverage_tags: ['financial'],
        },
      ],
    });
    expect(result.tasks[0]?.coverage_tags).toEqual(['market', 'osint']);
  });

  it('rejects coverage_tags outside the closed enum', () => {
    expect(() =>
      TaskDecompositionSchema.parse({
        tasks: [
          {
            ...makeTask('Market scan', 'market_intelligence_agent'),
            coverage_tags: ['marketing'],
          },
          makeTask('Cost model', 'finance_agent'),
        ],
      })
    ).toThrow();
  });

  it('coerces estimated_time_minutes from string', () => {
    const result = TaskDecompositionSchema.parse({
      tasks: [
        {
          ...makeTask('A', 'engineering_agent'),
          metadata: { estimated_time_minutes: '45' },
        },
        makeTask('B', 'backup_agent'),
      ],
    });
    expect(result.tasks[0]?.metadata?.estimated_time_minutes).toBe(45);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// HolisticAnalysisSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('HolisticAnalysisSchema', () => {
  it('accepts empty object with all defaults applied', () => {
    const result = HolisticAnalysisSchema.parse({});
    expect(result).toEqual({
      gaps: [],
      cross_references: [],
      thematic_connections: [],
      coherence_issues: [],
    });
  });

  it('accepts full input with populated arrays', () => {
    const full = {
      gaps: [{ type: 'data', description: 'Missing financials' }],
      cross_references: [{ from: 'engineering', to: 'finance' }],
      thematic_connections: ['innovation theme'],
      coherence_issues: [
        { severity: 'high', description: 'Conflicting timelines' },
      ],
    };
    const result = HolisticAnalysisSchema.parse(full);
    expect(result.gaps).toHaveLength(1);
    expect(result.coherence_issues).toHaveLength(1);
  });

  it('accepts partial input and defaults missing arrays', () => {
    const partial = {
      gaps: [{ type: 'market', description: 'No SWOT' }],
    };
    const result = HolisticAnalysisSchema.parse(partial);
    expect(result.gaps).toHaveLength(1);
    expect(result.cross_references).toEqual([]);
    expect(result.thematic_connections).toEqual([]);
    expect(result.coherence_issues).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// BenchmarkScoresSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('BenchmarkScoresSchema', () => {
  const validScores = {
    market_viability: 7,
    implementation_difficulty: 5,
    competitive_advantage: 8,
    financial_feasibility: 6,
    overall_success_probability: 7,
  };

  const validReasoning = Object.fromEntries(
    Object.keys(validScores).map(key => [
      key,
      {
        score: validScores[key as keyof typeof validScores],
        factors: [],
        evidence: [],
        concerns: [],
      },
    ])
  );

  const minValid = { scores: validScores, reasoning: validReasoning };

  it('accepts valid scores and reasoning', () => {
    const result = BenchmarkScoresSchema.parse(minValid);
    expect(result.scores).toMatchObject(validScores);
  });

  it('accepts boundary value 0 for all score fields', () => {
    const zeroScores = Object.fromEntries(
      Object.keys(validScores).map(k => [k, 0])
    );
    const zeroReasoning = Object.fromEntries(
      Object.keys(validScores).map(k => [k, { score: 0 }])
    );
    const result = BenchmarkScoresSchema.parse({
      scores: zeroScores,
      reasoning: zeroReasoning,
    });
    expect(Object.values(result.scores).every(v => v === 0)).toBe(true);
  });

  it('accepts boundary value 10 for all score fields', () => {
    const tenScores = Object.fromEntries(
      Object.keys(validScores).map(k => [k, 10])
    );
    const tenReasoning = Object.fromEntries(
      Object.keys(validScores).map(k => [k, { score: 10 }])
    );
    const result = BenchmarkScoresSchema.parse({
      scores: tenScores,
      reasoning: tenReasoning,
    });
    expect(Object.values(result.scores).every(v => v === 10)).toBe(true);
  });

  it('rejects score below 0', () => {
    const bad = {
      ...minValid,
      scores: { ...validScores, market_viability: -1 },
    };
    expect(() => BenchmarkScoresSchema.parse(bad)).toThrow();
  });

  it('rejects score above 10', () => {
    const bad = {
      ...minValid,
      scores: { ...validScores, competitive_advantage: 11 },
    };
    expect(() => BenchmarkScoresSchema.parse(bad)).toThrow();
  });

  it('rejects missing scores object', () => {
    expect(() =>
      BenchmarkScoresSchema.parse({ reasoning: validReasoning })
    ).toThrow();
  });

  it('rejects missing reasoning object', () => {
    expect(() =>
      BenchmarkScoresSchema.parse({ scores: validScores })
    ).toThrow();
  });

  it('applies default empty arrays for reasoning entry sub-fields', () => {
    const sparseReasoning = Object.fromEntries(
      Object.keys(validScores).map(k => [
        k,
        { score: validScores[k as keyof typeof validScores] },
      ])
    );
    const result = BenchmarkScoresSchema.parse({
      scores: validScores,
      reasoning: sparseReasoning,
    });
    const mv = result.reasoning.market_viability;
    expect(mv.factors).toEqual([]);
    expect(mv.evidence).toEqual([]);
    expect(mv.concerns).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// AGENT_OUTPUT_SCHEMAS registry
// ─────────────────────────────────────────────────────────────────────────────

describe('AGENT_OUTPUT_SCHEMAS registry', () => {
  const expectedAgentIds = [
    'engineering_ai',
    'finance_ai',
    'marketing_ai',
    'market_intelligence_ai',
    'osint_ai',
    'risk_analysis_ai',
    'consumer_psychology_ai',
    'legal_policy_ai',
    'engineering_agent',
    'finance_agent',
    'marketing_agent',
    'market_intelligence_agent',
    'backup_agent',
    'osint_agent',
    'risk_analysis_agent',
    'consumer_psychology_agent',
    'legal_policy_agent',
  ];

  it('contains entries for current production IDs and legacy aliases', () => {
    expect(Object.keys(AGENT_OUTPUT_SCHEMAS).sort()).toEqual(
      expectedAgentIds.sort()
    );
  });

  it('has exactly 17 entries', () => {
    expect(Object.keys(AGENT_OUTPUT_SCHEMAS)).toHaveLength(17);
  });

  it.each(expectedAgentIds)('maps "%s" to a valid ZodSchema', agentId => {
    const schema = AGENT_OUTPUT_SCHEMAS[agentId];
    expect(schema).toBeDefined();
    expect(schema).toHaveProperty('safeParse');
    expect(typeof schema!.safeParse).toBe('function');
  });

  it('does not contain non-agent schemas like TaskDecomposition', () => {
    expect(AGENT_OUTPUT_SCHEMAS).not.toHaveProperty('task_decomposition');
    expect(AGENT_OUTPUT_SCHEMAS).not.toHaveProperty('holistic_analysis');
    expect(AGENT_OUTPUT_SCHEMAS).not.toHaveProperty('benchmark_scores');
  });

  it('each schema accepts an object and returns a parse result', () => {
    for (const [, schema] of Object.entries(AGENT_OUTPUT_SCHEMAS)) {
      const result = schema.safeParse({});
      expect(typeof result.success).toBe('boolean');
    }
  });
});
