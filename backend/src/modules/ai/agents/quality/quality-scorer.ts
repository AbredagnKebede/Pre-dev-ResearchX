/**
 * Step 16 — Deterministic output quality scorer.
 *
 * Design principles:
 *   - Zero LLM calls — all features are computed from the markdown text itself.
 *   - Scores are [0..1]. Aggregate is the average of all feature scores.
 *   - Feature weights are equal to keep the scorer easy to reason about in
 *     production. When per-agent calibration data accumulates, weights can be
 *     tweaked per `agentId` via `ScorerOptions.featureWeights`.
 *   - Below-threshold detection triggers a re-run when
 *     `RESILIENCE_V1_QUALITY_AUTORERUN=true`. The scorer itself never causes
 *     side effects — callers decide what to do with the score.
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

export interface ScorerOptions {
  /** Default threshold is 0.4 per roadmap §11.16. Override per agent if needed. */
  threshold?: number;
  /** Target word count range for this agent's output. Defaults to [300, 3000]. */
  targetWordRange?: [number, number];
  /** Expected optional field names from the agent output schema (for completeness check). */
  optionalFields?: string[];
  /** Per-feature weight overrides (keys must be QualityFeature names). */
  featureWeights?: Partial<Record<keyof QualityFeatures, number>>;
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
  optionalFields: string[],
): number {
  if (optionalFields.length === 0) return 1.0;

  const populated = optionalFields.filter((field) => {
    const value = output[field];
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    return true;
  });

  return populated.length / optionalFields.length;
}

function scorePlaceholders(text: string): number {
  const hits = PLACEHOLDER_PATTERNS.filter((p) => p.test(text)).length;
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
  options: ScorerOptions = {},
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
  const totalWeight = featureNames.reduce((sum, name) => sum + (weights[name] ?? 1), 0);

  const score = totalWeight > 0 ? weightedSum / totalWeight : 0;

  return {
    score,
    features,
    belowThreshold: score < threshold,
    agentId,
  };
}
