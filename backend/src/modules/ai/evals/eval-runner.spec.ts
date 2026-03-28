import { runGoldenSetEval } from './eval-runner';
import { getGoldenEvalCases, type GoldenEvalCase } from './golden-set';
import { RUBRIC_DIMENSIONS } from './judge-rubric';

function passingOutput(testCase: GoldenEvalCase) {
  return {
    promptVersion: 'integration-synthesis-prompt-v1',
    schemaVersion: 'integration-synthesis-schema-v1',
    markdownReport: [
      '# Research Report',
      ...testCase.expectation.requiredSections.map((section) => `## ${section}\nDetailed analysis.`),
      `Risk coverage: ${testCase.expectation.expectedRiskCoverage.join(', ')}`,
      '- https://example.com/source-1',
      '- https://example.com/source-2',
      '- https://example.com/source-3',
      '- https://example.com/source-4',
    ].join('\n\n'),
    resultData: {
      retrieval_audit: {
        sources: Array.from(
          { length: testCase.expectation.minSourceCount },
          (_, index) => ({ id: `src-${index + 1}` }),
        ),
      },
    },
  };
}

const highJudgeScore = {
  scores: Object.fromEntries(RUBRIC_DIMENSIONS.map((dimension) => [dimension, 0.9])),
  rationale: Object.fromEntries(
    RUBRIC_DIMENSIONS.map((dimension) => [dimension, `${dimension} passes.`]),
  ),
};

describe('runGoldenSetEval', () => {
  it('produces a passing mocked eval report for the golden set', async () => {
    const report = await runGoldenSetEval(
      passingOutput,
      () => highJudgeScore,
      { cases: getGoldenEvalCases(), minScore: 0.75 },
    );

    expect(report.goldenSetVersion).toBe('golden-set-v1');
    expect(report.rubricVersion).toBe('golden-eval-rubric-v1');
    expect(report.passed).toBe(true);
    expect(report.results).toHaveLength(6);
    expect(report.results.every((result) => result.totalScore >= 0.75)).toBe(true);
  });

  it('fails when a versioned score regresses beyond threshold', async () => {
    const [testCase] = getGoldenEvalCases();
    const report = await runGoldenSetEval(
      passingOutput,
      () => highJudgeScore,
      {
        cases: [testCase!],
        regressionThreshold: 0.05,
        baselineScores: [
          {
            caseId: testCase!.id,
            promptVersion: 'integration-synthesis-prompt-v1',
            schemaVersion: 'integration-synthesis-schema-v1',
            score: 1,
          },
        ],
      },
    );

    expect(report.passed).toBe(false);
    expect(report.deltas[0]).toMatchObject({
      caseId: testCase!.id,
      regressed: true,
    });
    expect(report.results[0]!.failures.join('\n')).toContain('Score regressed');
  });
});
