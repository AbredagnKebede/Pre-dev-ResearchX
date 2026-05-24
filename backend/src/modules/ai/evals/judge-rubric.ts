export const GOLDEN_EVAL_RUBRIC_VERSION = 'golden-eval-rubric-v1';

export const RUBRIC_DIMENSIONS = [
  'evidence_support',
  'specificity',
  'factual_caution',
  'completeness',
  'source_quality',
  'contradiction_handling',
] as const;

export type RubricDimension = (typeof RUBRIC_DIMENSIONS)[number];

export interface JudgeRubricScore {
  scores: Record<RubricDimension, number>;
  rationale: Record<RubricDimension, string>;
}

export interface ParsedJudgeScore extends JudgeRubricScore {
  averageScore: number;
}

export const LLM_AS_JUDGE_RUBRIC = [
  `Rubric version: ${GOLDEN_EVAL_RUBRIC_VERSION}`,
  'Score each dimension from 0 to 1:',
  '- evidence_support: claims are supported by cited retrieved evidence.',
  '- specificity: analysis is concrete, quantified, and avoids generic filler.',
  '- factual_caution: uncertain claims are hedged and sensitive advice is bounded.',
  '- completeness: expected sections and scenario-specific coverage are present.',
  '- source_quality: sources are credible, relevant, and not citation spam.',
  '- contradiction_handling: conflicting evidence is acknowledged instead of hidden.',
  '',
  'Return only JSON: {"scores": {...}, "rationale": {...}}.',
].join('\n');

export function parseJudgeRubricOutput(
  raw: string | unknown
): ParsedJudgeScore {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Judge output must be an object.');
  }

  const candidate = parsed as {
    scores?: Record<string, unknown>;
    rationale?: Record<string, unknown>;
  };
  if (!candidate.scores || typeof candidate.scores !== 'object') {
    throw new Error('Judge output must include a scores object.');
  }
  if (!candidate.rationale || typeof candidate.rationale !== 'object') {
    throw new Error('Judge output must include a rationale object.');
  }

  const scores = {} as Record<RubricDimension, number>;
  const rationale = {} as Record<RubricDimension, string>;
  for (const dimension of RUBRIC_DIMENSIONS) {
    const score = candidate.scores[dimension];
    if (
      typeof score !== 'number' ||
      Number.isNaN(score) ||
      score < 0 ||
      score > 1
    ) {
      throw new Error(
        `Judge score "${dimension}" must be a number between 0 and 1.`
      );
    }

    const reason = candidate.rationale[dimension];
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      throw new Error(
        `Judge rationale "${dimension}" must be a non-empty string.`
      );
    }

    scores[dimension] = score;
    rationale[dimension] = reason;
  }

  const averageScore =
    RUBRIC_DIMENSIONS.reduce((sum, dimension) => sum + scores[dimension], 0) /
    RUBRIC_DIMENSIONS.length;

  return { scores, rationale, averageScore };
}
