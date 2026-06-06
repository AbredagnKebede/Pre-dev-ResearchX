import {
  COVERAGE_TAGS,
  CoverageTag,
} from '../validation/schemas/agent-output.schemas';
import { filterCoverageTagsByTier } from '../entitlements/agent-entitlements';

/**
 =====================================================================
 * Maps `(implementationIntent, industry)` → required `CoverageTag[]` so the
 * Project Manager AI's task decomposition is checked against a deterministic
 * floor instead of "trust the LLM."
 *
 * Why this matters:
 * v0 hard-coded "required agents" by ID, which broke any time the agent
 * registry changed. Tags decouple the requirement (what the project NEEDS
 * to cover) from the implementation (which agent satisfies it). Adding a
 * second market-intelligence agent doesn't change the policy.
 *
 * Policy is intentionally conservative: when in doubt, require more tags.
 * Operationally we want to OVER-cover and let the user request narrower
 * scope, not UNDER-cover and ship a hollow report.
 */

export { COVERAGE_TAGS };
export type { CoverageTag };

/**
 * Implementation intent — surfaces what the user plans to do with the
 * report (matches `research_projects.implementation_intent` enum used by
 * `submit-research.dto.ts`). Unknown values fall back to FULL coverage.
 */
export type ImplementationIntent =
  | 'launch'
  | 'pivot'
  | 'expand'
  | 'investigate'
  | 'fundraise'
  | string;

/**
 * Required coverage tags per (intent, industry).
 *
 * Encoding rules:
 *   - Every intent gets `market`, `tech`, and `risk` (minimum viable report).
 *   - `launch` & `expand` add `gtm`, `consumer`, `financial` because the
 *     user is acting on the report — they need go-to-market + monetisation.
 *   - `fundraise` adds `financial`, `consumer`, `gtm`, `osint` (investors
 *     ask all of these) — `osint` for IP/competitive intel.
 *   - `investigate` only requires the minimum — user is exploring.
 *   - Industry overrides: regulated industries always add `regulatory`.
 */
const INTENT_BASE_TAGS: Record<string, CoverageTag[]> = {
  launch: ['market', 'tech', 'risk', 'gtm', 'consumer', 'financial'],
  expand: ['market', 'tech', 'risk', 'gtm', 'consumer', 'financial'],
  fundraise: [
    'market',
    'tech',
    'risk',
    'financial',
    'consumer',
    'gtm',
    'osint',
  ],
  pivot: ['market', 'tech', 'risk', 'consumer', 'gtm'],
  investigate: ['market', 'tech', 'risk'],
};

const REGULATED_INDUSTRY_PATTERNS: RegExp[] = [
  /health/i,
  /medical/i,
  /pharma/i,
  /finance|fintech|bank|insurance/i,
  /defense|defence|military/i,
  /education|edtech/i,
  /government|gov/i,
  /energy|utilities/i,
  /food|beverage/i,
];

const FALLBACK_TAGS: CoverageTag[] = [
  'market',
  'tech',
  'risk',
  'gtm',
  'consumer',
  'financial',
];

/**
 * Compute the required tag set for a project. Order is preserved for
 * stable prompt rendering, but downstream comparisons should treat the
 * result as a set (use `Set` constructor at call site).
 */
export function requiredTagsFor(
  implementationIntent: ImplementationIntent | undefined | null,
  industry: string | undefined | null
): CoverageTag[] {
  const intent = (implementationIntent || '').toLowerCase();
  const baseTags = INTENT_BASE_TAGS[intent] ?? FALLBACK_TAGS;

  const needsRegulatory = industry
    ? REGULATED_INDUSTRY_PATTERNS.some(re => re.test(industry))
    : false;

  if (!needsRegulatory) return [...baseTags];

  if (baseTags.includes('regulatory')) return [...baseTags];
  return [...baseTags, 'regulatory'];
}

export function requiredTagsForTier(
  implementationIntent: ImplementationIntent | undefined | null,
  industry: string | undefined | null,
  tier: string | null | undefined
): CoverageTag[] {
  return filterCoverageTagsByTier(
    requiredTagsFor(implementationIntent, industry),
    tier
  ) as CoverageTag[];
}

/**
 * Identify which required tags are NOT covered by a task array's union of
 * `coverage_tags`. Returns `[]` when coverage is sufficient.
 */
export function missingTags(
  required: readonly CoverageTag[],
  taskCoverage: ReadonlyArray<readonly CoverageTag[]>
): CoverageTag[] {
  const covered = new Set<CoverageTag>();
  for (const tags of taskCoverage) {
    for (const t of tags) covered.add(t);
  }
  return required.filter(t => !covered.has(t));
}

/**
 * Default backup-task template per tag — used by Path B fallback when the
 * PM AI re-prompt cannot fill missing coverage. Each template is assigned
 * to the `backup_agent`, which always exists in the registry.
 *
 * Task names match the existing markdown section conventions so synthesis
 * threads the new sections into the report seamlessly.
 */
export interface BackupTaskTemplate {
  task_name: string;
  assigned_agent: string;
  coverage_tags: CoverageTag[];
}

const BACKUP_TEMPLATES: Record<CoverageTag, BackupTaskTemplate> = {
  market: {
    task_name: 'Market Landscape Overview',
    assigned_agent: 'backup_agent',
    coverage_tags: ['market'],
  },
  tech: {
    task_name: 'Technical Feasibility Snapshot',
    assigned_agent: 'backup_agent',
    coverage_tags: ['tech'],
  },
  regulatory: {
    task_name: 'Regulatory & Compliance Sweep',
    assigned_agent: 'backup_agent',
    coverage_tags: ['regulatory'],
  },
  gtm: {
    task_name: 'Go-To-Market Outline',
    assigned_agent: 'backup_agent',
    coverage_tags: ['gtm'],
  },
  financial: {
    task_name: 'Financial Viability Snapshot',
    assigned_agent: 'backup_agent',
    coverage_tags: ['financial'],
  },
  consumer: {
    task_name: 'Consumer / Audience Snapshot',
    assigned_agent: 'backup_agent',
    coverage_tags: ['consumer'],
  },
  risk: {
    task_name: 'Risk Register & Mitigations',
    assigned_agent: 'backup_agent',
    coverage_tags: ['risk'],
  },
  osint: {
    task_name: 'Open-Source Intelligence Brief',
    assigned_agent: 'backup_agent',
    coverage_tags: ['osint'],
  },
};

export function defaultTaskFor(tag: CoverageTag): BackupTaskTemplate {
  return BACKUP_TEMPLATES[tag];
}

/**
 * Hard rule from §11.6: max 50% of tasks may share one agent. This catches
 * the silent "everything routed to backup_agent" funnel that v0 produced
 * when the PM AI was uncertain. Returns the agent that violates the rule
 * (or `null` if the array is balanced).
 */
export function detectAgentSkew(
  tasks: ReadonlyArray<{ assigned_agent: string }>,
  maxShareRatio = 0.5
): { agent: string; share: number } | null {
  if (tasks.length === 0) return null;
  const counts = new Map<string, number>();
  for (const t of tasks) {
    counts.set(t.assigned_agent, (counts.get(t.assigned_agent) ?? 0) + 1);
  }
  for (const [agent, count] of counts) {
    const share = count / tasks.length;
    if (share > maxShareRatio) return { agent, share };
  }
  return null;
}
