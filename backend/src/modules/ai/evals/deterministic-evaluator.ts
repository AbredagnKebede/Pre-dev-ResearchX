import type { GoldenEvalCase } from './golden-set';

export interface EvalCandidateOutput {
  markdownReport: string;
  resultData: Record<string, unknown>;
  promptVersion: string;
  schemaVersion: string;
}

export interface DeterministicEvalResult {
  score: number;
  checks: {
    requiredSections: {
      score: number;
      missing: string[];
    };
    sources: {
      score: number;
      found: number;
      required: number;
    };
    forbiddenClaims: {
      score: number;
      hits: string[];
    };
    riskCoverage: {
      score: number;
      missing: string[];
    };
  };
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function countSources(output: EvalCandidateOutput): number {
  const auditSources = (
    output.resultData.retrieval_audit as { sources?: unknown } | undefined
  )?.sources;
  if (Array.isArray(auditSources)) return auditSources.length;

  const directSources = output.resultData.sources;
  if (Array.isArray(directSources)) return directSources.length;

  const urls = output.markdownReport.match(/https?:\/\/[^\s)>]+/g) ?? [];
  return new Set(urls).size;
}

function scoreMissing(total: number, missing: string[]): number {
  if (total === 0) return 1;
  return (total - missing.length) / total;
}

export function evaluateDeterministicProperties(
  testCase: GoldenEvalCase,
  output: EvalCandidateOutput
): DeterministicEvalResult {
  const searchable = normalize(
    `${output.markdownReport}\n${JSON.stringify(output.resultData)}`
  );

  const missingSections = testCase.expectation.requiredSections.filter(
    section => !searchable.includes(normalize(section))
  );
  const sourceCount = countSources(output);
  const forbiddenHits = testCase.expectation.forbiddenUnsupportedClaims.filter(
    claim => searchable.includes(normalize(claim))
  );
  const missingRisks = testCase.expectation.expectedRiskCoverage.filter(
    risk => !searchable.includes(normalize(risk))
  );

  const checks: DeterministicEvalResult['checks'] = {
    requiredSections: {
      score: scoreMissing(
        testCase.expectation.requiredSections.length,
        missingSections
      ),
      missing: missingSections,
    },
    sources: {
      score:
        testCase.expectation.minSourceCount <= 0
          ? 1
          : Math.min(1, sourceCount / testCase.expectation.minSourceCount),
      found: sourceCount,
      required: testCase.expectation.minSourceCount,
    },
    forbiddenClaims: {
      score: forbiddenHits.length === 0 ? 1 : 0,
      hits: forbiddenHits,
    },
    riskCoverage: {
      score: scoreMissing(
        testCase.expectation.expectedRiskCoverage.length,
        missingRisks
      ),
      missing: missingRisks,
    },
  };

  const score =
    (checks.requiredSections.score +
      checks.sources.score +
      checks.forbiddenClaims.score +
      checks.riskCoverage.score) /
    4;

  return { score, checks };
}
