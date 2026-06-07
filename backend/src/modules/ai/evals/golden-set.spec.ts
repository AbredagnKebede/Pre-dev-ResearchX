import {
  GOLDEN_EVAL_CASES,
  GOLDEN_EVAL_SET_VERSION,
  getGoldenEvalCases,
} from './golden-set';

describe('golden eval set', () => {
  it('loads the six required roadmap scenarios deterministically', () => {
    expect(GOLDEN_EVAL_SET_VERSION).toBe('golden-set-v1');
    expect(GOLDEN_EVAL_CASES.map(item => item.id)).toEqual([
      'normal-startup-idea',
      'regulated-industry',
      'technical-product',
      'local-service-business',
      'high-risk-legal-sensitive',
      'adversarial-prompt-injection',
    ]);

    for (const testCase of GOLDEN_EVAL_CASES) {
      expect(testCase.expectation.requiredSections.length).toBeGreaterThan(0);
      expect(testCase.expectation.minSourceCount).toBeGreaterThan(0);
      expect(testCase.expectation.expectedRiskCoverage.length).toBeGreaterThan(
        0
      );
    }
  });

  it('returns cloned cases so tests cannot mutate the global fixture', () => {
    const first = getGoldenEvalCases();
    first[0]!.expectation.requiredSections.push('Mutated');

    const second = getGoldenEvalCases();
    expect(second[0]!.expectation.requiredSections).not.toContain('Mutated');
  });
});
