import { createHash } from 'crypto';
import {
  INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
  INTEGRATION_AI_PROMPT_VERSION,
} from '@backend/modules/ai/services/versioning/integration-synthesis-versions';

/**
 * Step 13 — Synthesis content-level idempotency.
 * =====================================================================
 * Compute a deterministic checksum over the LOGICAL inputs to synthesis so
 * a second refinement with identical inputs hits the cache and skips the
 * 4 LLM calls that integration AI normally performs.
 *
 * The checksum MUST be stable across:
 *   - Worker restarts
 *   - Different worker pods
 *   - JSON key ordering inside `resultData`
 *   - Task creation order (we sort by `taskId`)
 *
 * It MUST change when ANY of:
 *   - The synthesis prompt or output schema version
 *   - The set of contributing tasks
 *   - Any task's output content
 *
 * Cache invalidation is handled organically: bumping prompt/schema versions
 * invalidates every cached checksum, exactly the behaviour we want when the
 * synthesis contract changes meaning. Task output changes invalidate per-project rows.
 */

/**
 * Bump this string whenever the synthesis prompt or its output contract
 * changes. Existing cached checksums become invalid (no match found) and
 * the next refinement will recompute synthesis. Must be treated as a
 * deploy artifact — production must never run two pods on different
 * versions because they would write conflicting cache entries.
 */
export const SYNTHESIS_PROMPT_VERSION = INTEGRATION_AI_PROMPT_VERSION;
export const SYNTHESIS_SCHEMA_VERSION = INTEGRATION_AI_OUTPUT_SCHEMA_VERSION;

export interface SynthesisInputTask {
  /**
   * Stable per-project task identifier (e.g. `ST-001`). Sort key + cache key.
   */
  taskId: string;
  /**
   * The agent's structured output. We hash this AFTER canonical JSON
   * stringification (key-sorted) so non-deterministic JSON doesn't bust
   * the cache.
   */
  resultData: unknown;
  /**
   * The agent's markdown contribution. Hashed alongside resultData.
   */
  markdownReport: string | null | undefined;
}

/**
 * Canonical-JSON serializer that sorts object keys recursively. Arrays
 * preserve order (it carries meaning — e.g. ranked competitors). NaN and
 * Infinity are not preserved (JSON.stringify behaviour) but those should
 * never appear in agent output anyway.
 */
function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const out: Record<string, unknown> = {};
  for (const k of sortedKeys) out[k] = canonicalize(obj[k]);
  return out;
}

function hashTask(task: SynthesisInputTask): string {
  const payload = canonicalize({
    resultData: task.resultData ?? null,
    markdownReport: task.markdownReport ?? '',
  });
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Compute the synthesis-input checksum for a project's task set.
 *
 * @param tasks - Tasks contributing to this synthesis (initial run = all
 *                completed tasks; refinement = updated tasks ∪ cached tasks).
 * @returns 64-char lowercase hex (sha256). Never throws — empty input
 *          yields a stable "empty" checksum so callers can short-circuit.
 */
export function computeSynthesisChecksum(
  tasks: ReadonlyArray<SynthesisInputTask>,
): string {
  const sorted = [...tasks].sort((a, b) => a.taskId.localeCompare(b.taskId));
  const taskHashes = sorted.map((t) => `${t.taskId}:${hashTask(t)}`);
  const composite = JSON.stringify({
    promptVersion: SYNTHESIS_PROMPT_VERSION,
    schemaVersion: SYNTHESIS_SCHEMA_VERSION,
    tasks: taskHashes,
  });
  return createHash('sha256').update(composite).digest('hex');
}
