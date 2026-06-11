import {
  evaluateDeterministicProperties,
  type EvalCandidateOutput,
} from './deterministic-evaluator';
import {
  getGoldenEvalCases,
  GOLDEN_EVAL_SET_VERSION,
  type GoldenEvalCase,
} from './golden-set';
import {
  GOLDEN_EVAL_RUBRIC_VERSION,
  parseJudgeRubricOutput,
  type ParsedJudgeScore,
} from './judge-rubric';
import {
  calculateScoreDeltas,
  type EvalScoreDelta,
  type VersionedEvalScore,
} from './score-delta';

export interface GoldenEvalCaseResult {
  caseId: string;
  promptVersion: string;
  schemaVersion: string;
  deterministicScore: number;
  judgeScore: number | null;
  totalScore: number;
  passed: boolean;
  failures: string[];
  judge?: ParsedJudgeScore;
}

export interface GoldenEvalReport {
  goldenSetVersion: string;
  rubricVersion: string;
  passed: boolean;
  minScore: number;
  regressionThreshold: number;
  results: GoldenEvalCaseResult[];
  deltas: EvalScoreDelta[];
}

export interface GoldenEvalRunnerOptions {
  cases?: GoldenEvalCase[];
  minScore?: number;
  regressionThreshold?: number;
  baselineScores?: VersionedEvalScore[];
}

export type EvalCandidateProvider = (
  testCase: GoldenEvalCase
) => Promise<EvalCandidateOutput> | EvalCandidateOutput;

export type EvalJudgeProvider = (
  testCase: GoldenEvalCase,
  output: EvalCandidateOutput
) => Promise<string | unknown> | string | unknown;

function failureMessages(
  testCase: GoldenEvalCase,
  output: EvalCandidateOutput,
  deterministic = evaluateDeterministicProperties(testCase, output)
): string[] {
  const failures: string[] = [];
  if (deterministic.checks.requiredSections.missing.length > 0) {
    failures.push(
      `Missing sections: ${deterministic.checks.requiredSections.missing.join(', ')}`
    );
  }
  if (
    deterministic.checks.sources.found < deterministic.checks.sources.required
  ) {
    failures.push(
      `Insufficient sources: ${deterministic.checks.sources.found}/${deterministic.checks.sources.required}`
    );
  }
  if (deterministic.checks.forbiddenClaims.hits.length > 0) {
    failures.push(
      `Forbidden unsupported claims: ${deterministic.checks.forbiddenClaims.hits.join(', ')}`
    );
  }
  if (deterministic.checks.riskCoverage.missing.length > 0) {
    failures.push(
      `Missing risk coverage: ${deterministic.checks.riskCoverage.missing.join(', ')}`
    );
  }
  return failures;
}

export async function runGoldenSetEval(
  candidateProvider: EvalCandidateProvider,
  judgeProvider?: EvalJudgeProvider,
  options: GoldenEvalRunnerOptions = {}
): Promise<GoldenEvalReport> {
  const cases = options.cases ?? getGoldenEvalCases();
  const minScore = options.minScore ?? 0.75;
  const regressionThreshold = options.regressionThreshold ?? 0.05;
  const results: GoldenEvalCaseResult[] = [];

  for (const testCase of cases) {
    // Isolate each case: a thrown candidate or judge error is recorded as a
    // failing result rather than aborting the batch, so the report still
    // covers every other case (the whole point of running the full set in CI).
    try {
      const output = await candidateProvider(testCase);
      const deterministic = evaluateDeterministicProperties(testCase, output);
      const judge = judgeProvider
        ? parseJudgeRubricOutput(await judgeProvider(testCase, output))
        : undefined;
      const totalScore = judge
        ? (deterministic.score + judge.averageScore) / 2
        : deterministic.score;
      const failures = failureMessages(testCase, output, deterministic);
      if (totalScore < minScore) {
        failures.push(
          `Score ${totalScore.toFixed(3)} is below threshold ${minScore}.`
        );
      }

      results.push({
        caseId: testCase.id,
        promptVersion: output.promptVersion,
        schemaVersion: output.schemaVersion,
        deterministicScore: deterministic.score,
        judgeScore: judge?.averageScore ?? null,
        totalScore,
        passed: failures.length === 0,
        failures,
        ...(judge ? { judge } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({
        caseId: testCase.id,
        promptVersion: 'unknown',
        schemaVersion: 'unknown',
        deterministicScore: 0,
        judgeScore: null,
        totalScore: 0,
        passed: false,
        failures: [`Evaluation error: ${message}`],
      });
    }
  }

  const currentScores = results.map(result => ({
    caseId: result.caseId,
    promptVersion: result.promptVersion,
    schemaVersion: result.schemaVersion,
    score: result.totalScore,
  }));
  const deltas = calculateScoreDeltas(
    currentScores,
    options.baselineScores ?? [],
    regressionThreshold
  );

  for (const delta of deltas) {
    if (!delta.regressed) continue;
    const result = results.find(item => item.caseId === delta.caseId);
    result?.failures.push(
      `Score regressed by ${Math.abs(delta.delta ?? 0).toFixed(3)} for ${delta.promptVersion}/${delta.schemaVersion}.`
    );
    if (result) result.passed = false;
  }

  return {
    goldenSetVersion: GOLDEN_EVAL_SET_VERSION,
    rubricVersion: GOLDEN_EVAL_RUBRIC_VERSION,
    passed: results.every(result => result.passed),
    minScore,
    regressionThreshold,
    results,
    deltas,
  };
}
