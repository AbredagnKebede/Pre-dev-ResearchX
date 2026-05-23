/**
 * Step 16 — Deterministic output quality scorer.
 *
 * Design principles:
 *   - Zero LLM calls — all features are computed from the markdown text itself.
 *   - Scores are [0..1]. Aggregate is the average of all feature scores.
 *   - Feature weights are equal to keep the scorer easy to reason about in
 *     production. When per-agent calibration data accumulates, weights can be
 *     tweaked per `agentId` via `ScorerOptions.featureWeights`.
 *   - Below-threshold detection is used by the task processor as a
 *     pre-completion gate. The scorer itself never causes side effects —
 *     callers decide whether to retry or fail the task.
 *
 * Features (all deterministic, no I/O):
 *   1. length_score        — content length vs per-agent target range
 *   2. completeness_score  — fraction of optional schema fields that are populated
 *   3. placeholder_score   — inverted presence of placeholder text
 *   4. citation_score      — URL density per 1000 chars
 *   5. structure_score     — heading depth + list use
 */

export interface QualityFeatures {
  length_score: number;
  completeness_score: number;
  placeholder_score: number;
  citation_score: number;
  structure_score: number;
}

export interface QualityResult {
  score: number;
  features: QualityFeatures;
  belowThreshold: boolean;
  agentId: string;
}

export type QualityFindingType =
  | 'missing_section'
  | 'unsupported_claim'
  | 'too_few_sources'
  | 'placeholder'
  | 'vague_recommendation'
  | 'schema_field_missing';

export interface QualityFinding {
  type: QualityFindingType;
  severity: 'warning' | 'error';
  path: string;
  message: string;
  repairInstruction: string;
}

export interface ScorerOptions {
  /** Default threshold is 0.4 per roadmap §11.16. Override per agent if needed. */
  threshold?: number;
  /** Target word count range for this agent's output. Defaults to [300, 3000]. */
  targetWordRange?: [number, number];
  /** Expected optional field names from the agent output schema (for completeness check). */
  optionalFields?: string[];
  /** Per-feature weight overrides (keys must be QualityFeature names). */
  featureWeights?: Partial<Record<keyof QualityFeatures, number>>;
  /** Expected markdown section headings for targeted repair diagnostics. */
  expectedSections?: string[];
  /** Required top-level result fields for targeted repair diagnostics. */
  requiredFields?: string[];
  /** Minimum source count when retrieval-backed evidence is expected. */
  minSources?: number;
}

const DEFAULT_THRESHOLD = 0.4;
const DEFAULT_TARGET_WORD_RANGE: [number, number] = [300, 3000];

// Placeholder strings that indicate an LLM returned un-filled template content.
// Keep this list small and precise to avoid false positives.
const PLACEHOLDER_PATTERNS = [
  /\[insert\b/i,
  /\[add\b/i,
  /\[todo\b/i,
  /\[your\b/i,
  /\bLOREM IPSUM\b/i,
  /placeholder/i,
  /\[PLACEHOLDER\]/i,
  /\[FILL IN\]/i,
  /\[TBD\]/i,
  /\[TO BE (DETERMINED|COMPLETED|ADDED)\]/i,
];

// Regex that matches common URL forms in markdown
const URL_REGEX = /https?:\/\/[^\s)>]+/g;

// Heading or list element indicators
const HEADING_REGEX = /^#{1,4}\s/m;
const LIST_ITEM_REGEX = /^[-*•]\s/m;
const NUMBERED_LIST_REGEX = /^\d+\.\s/m;
const VAGUE_RECOMMENDATION_PATTERNS = [
  /\b(consider|explore|leverage|optimi[sz]e|improve|enhance)\b/i,
  /\b(may|might|could|should)\b/i,
];

function isPopulated(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object')
    return Object.keys(value as Record<string, unknown>).length > 0;
  return true;
}

// ─── Feature scorers ──────────────────────────────────────────────────────────

function scoreLength(text: string, targetRange: [number, number]): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const [min, max] = targetRange;

  if (words < min) {
    // Linearly penalise shortness; 0 words → 0 score, min words → 1.0
    return Math.max(0, words / min);
  }
  if (words > max) {
    // Generous: tolerate up to 2× the max before penalising
    const overshot = (words - max) / max;
    return Math.max(0, 1 - overshot / 2);
  }
  return 1.0;
}

function scoreCompleteness(
  output: Record<string, unknown>,
  optionalFields: string[]
): number {
  if (optionalFields.length === 0) return 1.0;

  const populated = optionalFields.filter(field => isPopulated(output[field]));

  return populated.length / optionalFields.length;
}

function scorePlaceholders(text: string): number {
  const hits = PLACEHOLDER_PATTERNS.filter(p => p.test(text)).length;
  // Each detected placeholder subtracts 0.2; never below 0
  return Math.max(0, 1 - hits * 0.2);
}

function scoreCitations(text: string): number {
  if (text.length === 0) return 0;
  const urls = (text.match(URL_REGEX) ?? []).length;
  const per1000 = (urls / text.length) * 1000;
  // Target: ≥ 1 URL per 1000 chars. Cap score at 1.0 (more URLs beyond the
  // target add no quality signal — citation farming should not inflate score).
  return Math.min(1, per1000);
}

function scoreStructure(text: string): number {
  const hasHeadings = HEADING_REGEX.test(text);
  const hasLists = LIST_ITEM_REGEX.test(text) || NUMBERED_LIST_REGEX.test(text);

  // Count heading levels present (1–4 = max score 1.0, proportional)
  const headingLevels = new Set<number>();
  for (const match of text.matchAll(/^(#{1,4})\s/gm)) {
    // The capture group `(#{1,4})` is required (not optional), so it always
    // matches at runtime when the outer match hits — but tsc under
    // `noUncheckedIndexedAccess` cannot prove that. Default-to-0 keeps the
    // arithmetic well-defined for any pathological matcher implementation.
    const hashes = match[1] ?? '';
    if (hashes.length > 0) headingLevels.add(hashes.length);
  }
  const depthScore = Math.min(1, headingLevels.size / 2); // 2+ levels = full score

  const headingScore = hasHeadings ? 0.5 : 0;
  const listScore = hasLists ? 0.3 : 0;
  return Math.min(1, headingScore + listScore + depthScore * 0.2);
}

// ─── Aggregate ────────────────────────────────────────────────────────────────

/**
 * Score the textual output of a research task agent.
 *
 * @param markdown   The markdown report string produced by the agent.
 * @param agentId    Agent identifier — stored on the score record for dashboards.
 * @param resultData Parsed agent JSON output (for completeness scoring). Pass
 *                   an empty object if the schema has no optional fields.
 * @param options    Per-agent calibration overrides (all optional).
 */
export function scoreOutput(
  markdown: string,
  agentId: string,
  resultData: Record<string, unknown>,
  options: ScorerOptions = {}
): QualityResult {
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const targetWordRange = options.targetWordRange ?? DEFAULT_TARGET_WORD_RANGE;
  const optionalFields = options.optionalFields ?? [];
  const weights = options.featureWeights ?? {};

  const features: QualityFeatures = {
    length_score: scoreLength(markdown, targetWordRange),
    completeness_score: scoreCompleteness(resultData, optionalFields),
    placeholder_score: scorePlaceholders(markdown),
    citation_score: scoreCitations(markdown),
    structure_score: scoreStructure(markdown),
  };

  const featureNames = Object.keys(features) as (keyof QualityFeatures)[];
  const weightedSum = featureNames.reduce((sum, name) => {
    const w = weights[name] ?? 1;
    return sum + features[name] * w;
  }, 0);
  const totalWeight = featureNames.reduce(
    (sum, name) => sum + (weights[name] ?? 1),
    0
  );

  const score = totalWeight > 0 ? weightedSum / totalWeight : 0;

  return {
    score,
    features,
    belowThreshold: score < threshold,
    agentId,
  };
}

function normalizeHeading(value: string): string {
  return value
    .replace(/^#+\s*/, '')
    .trim()
    .toLowerCase();
}

function getSources(
  output: Record<string, unknown>
): Array<Record<string, unknown>> {
  return Array.isArray(output.sources)
    ? output.sources.filter(
        (source): source is Record<string, unknown> =>
          typeof source === 'object' && source !== null
      )
    : [];
}

function getClaims(
  output: Record<string, unknown>
): Array<Record<string, unknown>> {
  return Array.isArray(output.claims)
    ? output.claims.filter(
        (claim): claim is Record<string, unknown> =>
          typeof claim === 'object' && claim !== null
      )
    : [];
}

/**
 * Convert numeric quality signals into actionable, stable repair findings.
 * The findings are intentionally small and path-scoped so prompts can request
 * targeted patches instead of asking the model to regenerate a whole report.
 */
export function createQualityFindings(
  markdown: string,
  resultData: Record<string, unknown>,
  qualityResult: QualityResult,
  options: ScorerOptions = {}
): QualityFinding[] {
  const findings: QualityFinding[] = [];
  const normalizedMarkdown = markdown.toLowerCase();

  for (const section of options.expectedSections ?? []) {
    if (!normalizedMarkdown.includes(normalizeHeading(section))) {
      findings.push({
        type: 'missing_section',
        severity: 'error',
        path: `markdown_sections.${section}`,
        message: `Missing expected section: ${section}`,
        repairInstruction: `Add only the content needed for the "${section}" section.`,
      });
    }
  }

  for (const field of options.requiredFields ?? []) {
    if (!isPopulated(resultData[field])) {
      findings.push({
        type: 'schema_field_missing',
        severity: 'error',
        path: field,
        message: `Required result field is missing or empty: ${field}`,
        repairInstruction: `Populate "${field}" with concrete, task-specific content.`,
      });
    }
  }

  if (qualityResult.features.placeholder_score < 1) {
    findings.push({
      type: 'placeholder',
      severity: 'error',
      path: 'markdown_report',
      message: 'Output contains placeholder or template text.',
      repairInstruction:
        'Replace placeholders with specific researched analysis.',
    });
  }

  const sources = getSources(resultData);
  const minSources = options.minSources ?? 0;
  if (minSources > 0 && sources.length < minSources) {
    findings.push({
      type: 'too_few_sources',
      severity: 'error',
      path: 'sources',
      message: `Expected at least ${minSources} source(s), found ${sources.length}.`,
      repairInstruction:
        'Add only valid source records from the provided evidence set.',
    });
  }

  const sourceIds = new Set(
    sources
      .map(source => source.id)
      .filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      )
  );
  for (const [index, claim] of getClaims(resultData).entries()) {
    const evidenceIds = Array.isArray(claim.evidence_ids)
      ? claim.evidence_ids
      : [];
    const hasUnsupportedEvidence =
      evidenceIds.length === 0 ||
      evidenceIds.some(id => typeof id !== 'string' || !sourceIds.has(id));
    if (hasUnsupportedEvidence) {
      findings.push({
        type: 'unsupported_claim',
        severity: 'error',
        path: `claims.${index}.evidence_ids`,
        message: `Claim ${index + 1} lacks valid supporting evidence IDs.`,
        repairInstruction:
          'Attach valid evidence_ids from sources or rewrite the claim as an assumption.',
      });
    }
  }

  const recommendationLines = markdown
    .split('\n')
    .map(line => line.trim())
    .filter(line => /recommend|next step|action/i.test(line));
  const vagueRecommendation = recommendationLines.find(
    line =>
      VAGUE_RECOMMENDATION_PATTERNS.some(pattern => pattern.test(line)) &&
      !URL_REGEX.test(line) &&
      !/\d/.test(line)
  );
  if (vagueRecommendation) {
    findings.push({
      type: 'vague_recommendation',
      severity: 'warning',
      path: 'markdown_report.recommendations',
      message: `Recommendation is too vague: ${vagueRecommendation.substring(0, 160)}`,
      repairInstruction:
        'Replace vague recommendation wording with specific actions, constraints, and evidence.',
    });
  }

  if (findings.length === 0 && qualityResult.belowThreshold) {
    findings.push({
      type: 'vague_recommendation',
      severity: 'warning',
      path: 'markdown_report',
      message: `Quality score ${qualityResult.score.toFixed(3)} is below threshold without a single dominant feature failure.`,
      repairInstruction:
        'Strengthen only the weakest sections with concrete, sourced, task-specific detail.',
    });
  }

  return findings;
}
