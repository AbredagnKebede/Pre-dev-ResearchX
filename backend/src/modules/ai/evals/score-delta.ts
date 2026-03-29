export interface VersionedEvalScore {
  caseId: string;
  promptVersion: string;
  schemaVersion: string;
  score: number;
}

export interface EvalScoreDelta {
  caseId: string;
  promptVersion: string;
  schemaVersion: string;
  previousScore: number | null;
  currentScore: number;
  delta: number | null;
  regressed: boolean;
}

function versionKey(score: VersionedEvalScore): string {
  return `${score.caseId}:${score.promptVersion}:${score.schemaVersion}`;
}

export function calculateScoreDeltas(
  current: readonly VersionedEvalScore[],
  baseline: readonly VersionedEvalScore[],
  regressionThreshold = 0.05,
): EvalScoreDelta[] {
  const baselineByVersion = new Map(
    baseline.map((score) => [versionKey(score), score]),
  );

  return current.map((score) => {
    const previous = baselineByVersion.get(versionKey(score));
    const delta = previous ? score.score - previous.score : null;

    return {
      caseId: score.caseId,
      promptVersion: score.promptVersion,
      schemaVersion: score.schemaVersion,
      previousScore: previous?.score ?? null,
      currentScore: score.score,
      delta,
      regressed: delta !== null && delta < -regressionThreshold,
    };
  });
}
