import {
  attachRetrievalAudit,
  formatEvidenceContractMarkdown,
  formatEvidenceForPrompt,
  validateEvidenceGrounding,
} from './evidence-grounding';
import type { RetrievalResult } from './retrieval.types';

const retrievalResult: RetrievalResult = {
  sources: [
    {
      id: 'src-1',
      title: 'Source One',
      url: 'https://example.com/one',
      publisher: 'example.com',
      retrieved_at: '2026-05-08T00:00:00.000Z',
      content_hash: 'hash-1',
      source_type: 'web',
      credibility_score: 0.7,
      snippet: 'Evidence snippet',
    },
  ],
  metadata: {
    provider: 'fixture',
    query: 'fixture query',
    query_fingerprint: 'query-hash',
    retrieval_policy_version: 'retrieval-v1',
    retrieved_at: '2026-05-08T00:00:00.000Z',
    degraded: false,
  },
};

describe('evidence grounding utilities', () => {
  it('formats retrieved evidence into prompt-safe context with IDs', () => {
    const prompt = formatEvidenceForPrompt(retrievalResult.sources);

    expect(prompt).toContain('Retrieved Evidence Context');
    expect(prompt).toContain('Evidence ID: src-1');
    expect(prompt).toContain('"claims"');
    expect(prompt).toContain('"assumptions"');
    expect(prompt).toContain('"data_freshness"');
  });

  it('returns no prompt evidence block when no sources are available', () => {
    expect(formatEvidenceForPrompt([])).toBe('');
  });

  it('accepts claims that cite retrieved evidence IDs', () => {
    const result = validateEvidenceGrounding(
      {
        sources: [
          {
            id: 'src-1',
            title: 'Source One',
            url: 'https://example.com/one',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        claims: [
          {
            claim: 'Market demand exists.',
            confidence: 'medium',
            evidence_ids: ['src-1'],
          },
        ],
        assumptions: ['Demand remains concentrated in urban areas.'],
        limitations: ['Only one source was retrieved.'],
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'medium',
      },
      retrievalResult.sources
    );

    expect(result).toEqual({ valid: true, errors: [] });
  });

  it('accepts limitations and assumptions returned as prose strings', () => {
    const result = validateEvidenceGrounding(
      {
        sources: [
          {
            id: 'src-1',
            title: 'Source One',
            url: 'https://example.com/one',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        claims: [
          {
            claim: 'Market demand exists.',
            confidence: 'medium',
            evidence_ids: ['src-1'],
          },
        ],
        assumptions: 'Demand remains concentrated in urban areas.',
        limitations: 'Only one source was retrieved.',
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'medium',
      },
      retrievalResult.sources
    );

    expect(result).toEqual({ valid: true, errors: [] });
  });

  it('rejects claims that do not cite retrieved evidence', () => {
    const result = validateEvidenceGrounding(
      {
        sources: [
          {
            id: 'src-1',
            title: 'Source One',
            url: 'https://example.com/one',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        claims: [
          {
            claim: 'Unsupported claim.',
            confidence: 'low',
            evidence_ids: ['missing'],
          },
        ],
        assumptions: [],
        limitations: [],
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'low',
      },
      retrievalResult.sources
    );

    expect(result.valid).toBe(false);
    expect(result.errors.join('; ')).toContain('unknown source ID "missing"');
  });

  it('rejects source references outside the retrieved evidence set', () => {
    const result = validateEvidenceGrounding(
      {
        claims: [{ claim: 'Market demand exists.', evidence_ids: ['missing'] }],
        sources: [
          {
            id: 'missing',
            title: 'Missing',
            url: 'https://example.com/missing',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        assumptions: [],
        limitations: [],
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'medium',
      },
      retrievalResult.sources
    );

    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      'sources[0] references unknown evidence ID "missing".'
    );
  });

  it('rejects outputs without claims when evidence is required', () => {
    const result = validateEvidenceGrounding({}, retrievalResult.sources);

    expect(result.valid).toBe(false);
    expect(result.errors.join('; ')).toContain('claims');
  });

  it('rejects retrieved web sources without usable URL metadata', () => {
    const result = validateEvidenceGrounding(
      {
        claims: [{ claim: 'Market demand exists.', evidence_ids: ['src-1'] }],
        sources: [
          {
            id: 'src-1',
            title: 'Source One',
            url: 'https://example.com/one',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        assumptions: [],
        limitations: [],
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'medium',
      },
      [{ ...retrievalResult.sources[0]!, url: '' }]
    );

    expect(result.valid).toBe(false);
    expect(result.errors.join('; ')).toContain(
      'without a valid retrieved source URL'
    );
  });

  it('rejects grounding when no retrieved evidence IDs are available', () => {
    const result = validateEvidenceGrounding(
      {
        claims: [{ claim: 'Market demand exists.', evidence_ids: ['src-1'] }],
        sources: [
          {
            id: 'src-1',
            title: 'Source One',
            url: 'https://example.com/one',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        assumptions: [],
        limitations: [],
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'medium',
      },
      []
    );

    expect(result).toEqual({
      valid: false,
      errors: ['No retrieved evidence IDs are available for grounding.'],
    });
  });

  it('rejects cited retrieved sources missing retrieved_at metadata', () => {
    const result = validateEvidenceGrounding(
      {
        claims: [{ claim: 'Market demand exists.', evidence_ids: ['src-1'] }],
        sources: [
          {
            id: 'src-1',
            title: 'Source One',
            url: 'https://example.com/one',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        assumptions: [],
        limitations: [],
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'medium',
      },
      [{ ...retrievalResult.sources[0]!, retrieved_at: '' }]
    );

    expect(result.valid).toBe(false);
    expect(result.errors.join('; ')).toContain('without retrieved_at metadata');
  });

  it('rejects source URLs that do not match retrieved source metadata', () => {
    const result = validateEvidenceGrounding(
      {
        claims: [{ claim: 'Market demand exists.', evidence_ids: ['src-1'] }],
        sources: [
          {
            id: 'src-1',
            title: 'Source One',
            url: 'https://example.com/different',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        assumptions: [],
        limitations: [],
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'medium',
      },
      retrievalResult.sources
    );

    expect(result.valid).toBe(false);
    expect(result.errors.join('; ')).toContain(
      'does not match retrieved source metadata'
    );
  });

  it('attaches retrieval audit metadata to result data', () => {
    const output = attachRetrievalAudit({ claims: [] }, retrievalResult);

    expect(output.retrieval_audit).toMatchObject({
      provider: 'fixture',
      sources: retrievalResult.sources,
    });
  });

  it('formats evidence contract metadata for markdown reports', () => {
    const markdown = formatEvidenceContractMarkdown({
      claims: [
        {
          claim: 'Demand exists.',
          confidence: 'high',
          evidence_ids: ['src-1'],
        },
      ],
      assumptions: ['The market remains stable.'],
      limitations: ['Limited public data.'],
      data_freshness: 'Retrieved on 2026-05-08.',
      confidence: 'high',
      retrieval_audit: { sources: retrievalResult.sources },
    });

    expect(markdown).toContain('Evidence And Source Notes');
    expect(markdown).toContain('Demand exists.');
    expect(markdown).toContain('The market remains stable.');
    expect(markdown).toContain('Limited public data.');
    expect(markdown).toContain('https://example.com/one');
  });

  it('rejects a cited source whose URL is present but malformed', () => {
    const result = validateEvidenceGrounding(
      {
        claims: [{ claim: 'Demand exists.', evidence_ids: ['src-1'] }],
        sources: [
          {
            id: 'src-1',
            title: 'Source One',
            url: 'https://example.com/one',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        assumptions: [],
        limitations: [],
        data_freshness: 'Retrieved on 2026-05-08.',
        confidence: 'medium',
      },
      [{ ...retrievalResult.sources[0]!, url: 'not a valid url' }]
    );

    expect(result.valid).toBe(false);
    expect(result.errors.join('; ')).toContain(
      'without a valid retrieved source URL'
    );
  });

  it('lists sources declared in output.sources even without claim citations', () => {
    const markdown = formatEvidenceContractMarkdown({
      claims: [],
      sources: [
        {
          id: 'src-9',
          title: 'Standalone Source',
          url: 'https://example.com/nine',
          publisher: 'example.com',
          retrieved_at: '2026-05-08T00:00:00.000Z',
        },
      ],
    });

    expect(markdown).toContain('Sources');
    expect(markdown).toContain('[src-9] Standalone Source');
    expect(markdown).toContain('https://example.com/nine');
  });

  it('returns an empty string when the contract has no usable content', () => {
    expect(formatEvidenceContractMarkdown({})).toBe('');
    expect(
      formatEvidenceContractMarkdown({
        claims: [],
        assumptions: [],
        limitations: [],
      })
    ).toBe('');
  });
});
