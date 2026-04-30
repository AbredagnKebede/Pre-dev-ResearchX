import {
  getLLMResponseFixture,
  listLLMResponseFixtureKinds,
} from './llm-response-fixtures';

describe('LLM response fixtures', () => {
  it('exposes every deterministic response shape required by the Step 0 baseline', () => {
    expect(listLLMResponseFixtureKinds()).toEqual([
      'validOutput',
      'malformedJson',
      'emptyResponse',
      'lowQualityOutput',
      'providerTimeout',
      'rateLimit',
    ]);
  });

  it('returns source-backed valid output with a successful agent result', () => {
    const fixture = getLLMResponseFixture('validOutput');

    expect(fixture.agentResult).toMatchObject({
      success: true,
      result_data: expect.objectContaining({
        claims: [
          expect.objectContaining({
            evidence_ids: ['src-web-001'],
          }),
        ],
        sources: [
          expect.objectContaining({
            id: 'src-web-001',
            url: expect.stringContaining('https://example.com/'),
          }),
        ],
      }),
      markdown_report: expect.stringContaining('## Market Intelligence'),
    });
  });

  it('keeps malformed and empty responses deterministic for parser failure tests', () => {
    expect(getLLMResponseFixture('malformedJson').rawContent).toBe(
      '{"executive_summary":"Missing closing brace"',
    );
    expect(getLLMResponseFixture('emptyResponse').rawContent).toBe('');
  });

  it('models low-quality output separately from malformed output', () => {
    const fixture = getLLMResponseFixture('lowQualityOutput');

    expect(() => JSON.parse(fixture.rawContent)).not.toThrow();
    expect(fixture.agentResult?.markdown_report).toContain('Not available.');
    expect(fixture.agentResult?.result_data.sources).toEqual([]);
  });

  it('models timeout and rate-limit failures as retryable provider errors', () => {
    expect(getLLMResponseFixture('providerTimeout').error).toMatchObject({
      code: 'LLM_TIMEOUT',
      retryable: true,
    });
    expect(getLLMResponseFixture('rateLimit').error).toMatchObject({
      code: 'LLM_RATE_LIMIT',
      retryable: true,
    });
  });

  it('returns clones so individual tests can mutate fixtures without leaking state', () => {
    const first = getLLMResponseFixture('validOutput');
    const second = getLLMResponseFixture('validOutput');

    first.agentResult!.result_data.executive_summary = 'mutated';

    expect(second.agentResult!.result_data.executive_summary).not.toBe('mutated');
  });
});
