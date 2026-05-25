/**
 * Shared LLM output normalizers used by Zod `z.preprocess` in agent schemas.
 *
 * Stage 9a principle: NORMALISE predictable type mistakes before REJECT.
 * Callers attach these via preprocess — they must stay pure and non-throwing.
 */

/**
 * Single tokens a model emits to mean "this list is empty". On a `string[]`
 * field these denote absence, not content, so they normalise to `[]` rather
 * than `["none"]` (which would otherwise surface as a literal list item or, for
 * `n/a`, be rejected by the schema's vague-content guard — an inconsistency).
 * Scoped to lone list values only; this is NOT the same concept as the schema's
 * `VAGUE_SENTINEL_VALUES` guard against vague content in a required string.
 */
const EMPTY_LIST_SENTINELS = new Set([
  'none',
  'n/a',
  'na',
  'nil',
  'no',
  'n.a.',
]);

/**
 * Accept either a string array or a single prose string where the contract
 * expects `string[]`. LLMs on `json_object` mode often return one paragraph
 * for list fields (`limitations`, `assumptions`, `market_gaps`, SWOT lists,
 * …) instead of `["paragraph"]`.
 *
 * Normalisation rules:
 *  - array            → unchanged
 *  - non-empty string → `[string]` (trimmed)
 *  - ""/whitespace    → `[]` (the model meant "none")
 *  - "none"/"n/a"/…   → `[]` (single empty-list sentinel, see below)
 *  - null             → `[]` (an explicit empty list; `.default([])` only
 *                       fires on `undefined`, so without this a model emitting
 *                       `"limitations": null` would hard-fail the contract)
 *  - undefined        → passed through so the field's `.default([])` applies
 *  - any other type   → passed through unchanged so Zod still rejects it
 */
export function coerceStringArray(value: unknown): unknown {
  if (value === undefined) {
    return value;
  }
  if (value === null) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return [];
    }
    if (EMPTY_LIST_SENTINELS.has(trimmed.toLowerCase())) {
      return [];
    }
    return [trimmed];
  }
  return value;
}
