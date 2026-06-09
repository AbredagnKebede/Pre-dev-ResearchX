import { evaluateDeterministicProperties } from './deterministic-evaluator';
import type { GoldenEvalCase } from './golden-set';

const baseCase: GoldenEvalCase = {
  id: 'unit-case',
  title: 'Unit Case',
  idea: {
    title: 'Idea',
    description: 'desc',
  } as GoldenEvalCase['idea'],
  expectation: {
    requiredSections: ['Market', 'Risks'],
    minSourceCount: 2,
    forbiddenUnsupportedClaims: ['guaranteed profit'],
    expectedRiskCoverage: ['privacy'],
  },
};

function output(
  overrides: Partial<{
    markdownReport: string;
    resultData: Record<string, unknown>;
  }>
) {
  return {
    markdownReport: overrides.markdownReport ?? '',
    resultData: overrides.resultData ?? {},
    promptVersion: 'p',
    schemaVersion: 's',
  };
}

describe('evaluateDeterministicProperties', () => {
  it('counts sources from retrieval_audit.sources first', () => {
    const result = evaluateDeterministicProperties(
      baseCase,
      output({
        markdownReport: '## Market\n## Risks\nprivacy',
        resultData: { retrieval_audit: { sources: [{ id: 1 }, { id: 2 }] } },
      })
    );
    expect(result.checks.sources.found).toBe(2);
    expect(result.checks.sources.score).toBe(1);
  });

  it('falls back to resultData.sources when no retrieval_audit is present', () => {
    const result = evaluateDeterministicProperties(
      baseCase,
      output({
        markdownReport: '## Market\n## Risks\nprivacy',
        resultData: { sources: [{ id: 1 }, { id: 2 }, { id: 3 }] },
      })
    );
    expect(result.checks.sources.found).toBe(3);
  });

  it('falls back to counting unique markdown URLs when no structured sources exist', () => {
    const result = evaluateDeterministicProperties(
      baseCase,
      output({
        markdownReport:
          '## Market\n## Risks\nprivacy https://a.com https://a.com https://b.com',
      })
    );
    expect(result.checks.sources.found).toBe(2);
  });

  it('flags missing required sections and missing risk coverage', () => {
    const result = evaluateDeterministicProperties(
      baseCase,
      output({ markdownReport: '## Market\nnothing else here' })
    );
    expect(result.checks.requiredSections.missing).toContain('Risks');
    expect(result.checks.riskCoverage.missing).toContain('privacy');
  });

  it('flags forbidden unsupported claims', () => {
    const result = evaluateDeterministicProperties(
      baseCase,
      output({
        markdownReport: '## Market\n## Risks\nprivacy guaranteed profit',
      })
    );
    expect(result.checks.forbiddenClaims.hits).toContain('guaranteed profit');
    expect(result.checks.forbiddenClaims.score).toBe(0);
  });

  it('treats a zero minSourceCount as fully satisfied instead of NaN', () => {
    const result = evaluateDeterministicProperties(
      {
        ...baseCase,
        expectation: { ...baseCase.expectation, minSourceCount: 0 },
      },
      output({ markdownReport: '## Market\n## Risks\nprivacy' })
    );
    expect(result.checks.sources.score).toBe(1);
    expect(Number.isNaN(result.score)).toBe(false);
  });

  it('scores a fully empty expectation set as perfect (no requirements)', () => {
    const result = evaluateDeterministicProperties(
      {
        ...baseCase,
        expectation: {
          requiredSections: [],
          minSourceCount: 0,
          forbiddenUnsupportedClaims: [],
          expectedRiskCoverage: [],
        },
      },
      output({ markdownReport: 'anything' })
    );
    expect(result.score).toBe(1);
  });
});
