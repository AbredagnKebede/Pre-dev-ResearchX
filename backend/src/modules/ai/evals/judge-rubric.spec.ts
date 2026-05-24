import {
  GOLDEN_EVAL_RUBRIC_VERSION,
  LLM_AS_JUDGE_RUBRIC,
  RUBRIC_DIMENSIONS,
  parseJudgeRubricOutput,
} from './judge-rubric';

const validJudgeOutput = {
  scores: Object.fromEntries(
    RUBRIC_DIMENSIONS.map(dimension => [dimension, 0.8])
  ),
  rationale: Object.fromEntries(
    RUBRIC_DIMENSIONS.map(dimension => [
      dimension,
      `${dimension} is acceptable.`,
    ])
  ),
};

describe('judge rubric parser', () => {
  it('documents the offline LLM-as-judge rubric version', () => {
    expect(GOLDEN_EVAL_RUBRIC_VERSION).toBe('golden-eval-rubric-v1');
    expect(LLM_AS_JUDGE_RUBRIC).toContain(GOLDEN_EVAL_RUBRIC_VERSION);
    for (const dimension of RUBRIC_DIMENSIONS) {
      expect(LLM_AS_JUDGE_RUBRIC).toContain(dimension);
    }
  });

  it('parses and averages valid judge JSON', () => {
    const parsed = parseJudgeRubricOutput(JSON.stringify(validJudgeOutput));
    expect(parsed.averageScore).toBeCloseTo(0.8);
    expect(parsed.scores.evidence_support).toBe(0.8);
  });

  it('rejects missing or out-of-range judge scores', () => {
    expect(() =>
      parseJudgeRubricOutput({
        ...validJudgeOutput,
        scores: { ...validJudgeOutput.scores, evidence_support: 1.2 },
      })
    ).toThrow('between 0 and 1');

    expect(() =>
      parseJudgeRubricOutput({
        scores: {},
        rationale: validJudgeOutput.rationale,
      })
    ).toThrow('Judge score "evidence_support"');
  });

  it('rejects non-object judge output', () => {
    expect(() => parseJudgeRubricOutput('null')).toThrow(
      'Judge output must be an object.'
    );
  });

  it('rejects output missing the scores object', () => {
    expect(() =>
      parseJudgeRubricOutput({ rationale: validJudgeOutput.rationale })
    ).toThrow('must include a scores object');
  });

  it('rejects output missing the rationale object', () => {
    expect(() =>
      parseJudgeRubricOutput({ scores: validJudgeOutput.scores })
    ).toThrow('must include a rationale object');
  });

  it('rejects empty or non-string rationale entries', () => {
    expect(() =>
      parseJudgeRubricOutput({
        scores: validJudgeOutput.scores,
        rationale: { ...validJudgeOutput.rationale, evidence_support: '   ' },
      })
    ).toThrow('Judge rationale "evidence_support"');
  });
});
