export type LLMResponseFixtureKind =
  | 'validOutput'
  | 'malformedJson'
  | 'emptyResponse'
  | 'lowQualityOutput'
  | 'providerTimeout'
  | 'rateLimit';

export interface LLMResponseFixture {
  kind: LLMResponseFixtureKind;
  description: string;
  rawContent: string;
  parsedOutput?: Record<string, unknown>;
  agentResult?: {
    success: boolean;
    result_data: Record<string, unknown>;
    markdown_report: string;
  };
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
}

const validParsedOutput = {
  executive_summary:
    'The opportunity is viable for a focused pilot because customer pain, workflow fit, and integration paths are clearly scoped.',
  key_findings: [
    'Target users already pay for adjacent workflow tools.',
    'The MVP can be validated with a narrow integration surface.',
  ],
  claims: [
    {
      claim:
        'The strongest early signal is willingness to pay for workflow automation in the target segment.',
      confidence: 'medium',
      evidence_ids: ['src-web-001'],
    },
  ],
  sources: [
    {
      id: 'src-web-001',
      title: 'Representative market source',
      url: 'https://example.com/researchx-fixture-market-source',
      publisher: 'ResearchX Fixture Publisher',
      retrieved_at: '2026-05-08T00:00:00.000Z',
      source_type: 'web',
      credibility_score: 0.82,
    },
  ],
  assumptions: ['Fixture data is synthetic and intended only for deterministic tests.'],
  limitations: ['The fixture does not represent real market research.'],
};

const validMarkdown = [
  '## Market Intelligence',
  '',
  'The target market shows a focused path for a pilot launch.',
  '',
  '### Evidence',
  '',
  '- src-web-001: Representative market source',
].join('\n');

const lowQualityParsedOutput = {
  executive_summary: 'Not available.',
  key_findings: ['Not available.'],
  claims: [],
  sources: [],
  assumptions: [],
  limitations: [],
};

const lowQualityMarkdown = [
  '## Market Intelligence',
  '',
  'Not available.',
  '',
  'No sources were found.',
].join('\n');

const FIXTURES: Record<LLMResponseFixtureKind, LLMResponseFixture> = {
  validOutput: {
    kind: 'validOutput',
    description: 'Strict JSON and markdown that represent a successful expert-agent response.',
    rawContent: JSON.stringify(validParsedOutput),
    parsedOutput: validParsedOutput,
    agentResult: {
      success: true,
      result_data: validParsedOutput,
      markdown_report: validMarkdown,
    },
  },
  malformedJson: {
    kind: 'malformedJson',
    description: 'Truncated JSON used to exercise parser and repair paths.',
    rawContent: '{"executive_summary":"Missing closing brace"',
  },
  emptyResponse: {
    kind: 'emptyResponse',
    description: 'Empty provider response used to exercise empty-content handling.',
    rawContent: '',
  },
  lowQualityOutput: {
    kind: 'lowQualityOutput',
    description: 'Structurally valid but low-value output used by quality-gate tests.',
    rawContent: JSON.stringify(lowQualityParsedOutput),
    parsedOutput: lowQualityParsedOutput,
    agentResult: {
      success: true,
      result_data: lowQualityParsedOutput,
      markdown_report: lowQualityMarkdown,
    },
  },
  providerTimeout: {
    kind: 'providerTimeout',
    description: 'Retryable provider timeout used by task retry tests.',
    rawContent: '',
    error: {
      code: 'LLM_TIMEOUT',
      message: 'Provider timed out while generating a fixture response.',
      retryable: true,
    },
  },
  rateLimit: {
    kind: 'rateLimit',
    description: 'Retryable provider rate limit used by task retry tests.',
    rawContent: '',
    error: {
      code: 'LLM_RATE_LIMIT',
      message: 'Provider rate limit exceeded while generating a fixture response.',
      retryable: true,
    },
  },
};

export function listLLMResponseFixtureKinds(): LLMResponseFixtureKind[] {
  return Object.keys(FIXTURES) as LLMResponseFixtureKind[];
}

export function getLLMResponseFixture(kind: LLMResponseFixtureKind): LLMResponseFixture {
  return structuredClone(FIXTURES[kind]);
}
