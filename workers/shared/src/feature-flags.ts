/**
 * Resilience v1 feature flags.
 *
 * Each Sprint 1–2 fix ships behind a flag defaulting OFF in production. The
 * flag wraps the new behaviour so a single env-var flip can revert to the v0
 * code path without redeploy.
 *
 * Convention:
 *   RESILIENCE_V1_<STEP_NAME>=true  → new behaviour active
 *   RESILIENCE_V1_<STEP_NAME>=false → fall back to v0 code path
 *
 * Read once at process start so a single ground truth governs the entire run.
 */

function envBool(name: string, defaultValue: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === null || raw === '') {
    return defaultValue;
  }
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

export interface ResilienceFlags {
  ERROR_HIERARCHY: boolean;
  RECLAIM: boolean;
  REFINEMENT_UPSERT: boolean;
  TASK_NAME_FIX: boolean;
  SUBSTATES: boolean;
  RECONCILER_ACT: boolean;
  SHARED_SERVICES: boolean;
  ZOD_STAGE_1: boolean;
  ZOD_STAGE_2: boolean;
  ZOD_STAGE_3: boolean;
  BUDGET: boolean;
  COVERAGE: boolean;
  SYNTHESIS_CHECKSUM: boolean;
  DYNAMIC_THRESHOLDS: boolean;
  PER_SECTION_RETRY: boolean;
  QUALITY_AUTORERUN: boolean;
  /** Step 15 — inject/extract traceparent in BullMQ payloads */
  TRACING: boolean;
  /** Step 17 — retain failed jobs in dead-letter queue instead of discarding */
  DEAD_LETTER: boolean;
  /** Step 18 — populate research_workflow shadow row on submit */
  WORKFLOW_SHADOW: boolean;
  /** Step 19 — run reconciler v2 dry-run path and emit disagreement counter */
  RECONCILER_V2_DRYRUN: boolean;
  /**
   * Step 20 — route new project processing through research_workflow instead of
   * research_projects.status. Only flip after Step 19 disagreement < 1% for 14 days.
   */
  WORKFLOW_CUTOVER: boolean;
}

export function readResilienceFlags(): ResilienceFlags {
  return {
    // Sprint 1 flags (steps already shipped) default ON; their toggles only
    // exist for emergency rollback during the post-flip 7-day review window.
    ERROR_HIERARCHY: envBool('RESILIENCE_V1_ERROR_HIERARCHY', true),
    RECLAIM: envBool('RESILIENCE_V1_RECLAIM', true),
    REFINEMENT_UPSERT: envBool('RESILIENCE_V1_REFINEMENT_UPSERT', true),
    TASK_NAME_FIX: envBool('RESILIENCE_V1_TASK_NAME', true),
    SUBSTATES: envBool('RESILIENCE_V1_SUBSTATES', true),
    RECONCILER_ACT: envBool('RESILIENCE_V1_RECONCILER_ACT', true),
    // Sprint 2 flags default OFF until DoD is met per 00_overview.md.
    SHARED_SERVICES: envBool('RESILIENCE_V1_SHARED_SERVICES', false),
    ZOD_STAGE_1: envBool('RESILIENCE_V1_ZOD_STAGE_1', false),
    ZOD_STAGE_2: envBool('RESILIENCE_V1_ZOD_STAGE_2', false),
    ZOD_STAGE_3: envBool('RESILIENCE_V1_ZOD_STAGE_3', false),
    BUDGET: envBool('RESILIENCE_V1_BUDGET', false),
    COVERAGE: envBool('RESILIENCE_V1_COVERAGE', false),
    SYNTHESIS_CHECKSUM: envBool('RESILIENCE_V1_SYNTHESIS_CHECKSUM', false),
    DYNAMIC_THRESHOLDS: envBool('RESILIENCE_V1_DYNAMIC_THRESHOLDS', false),
    PER_SECTION_RETRY: envBool('RESILIENCE_V1_PER_SECTION_RETRY', false),
    QUALITY_AUTORERUN: envBool('RESILIENCE_V1_QUALITY_AUTORERUN', false),
    // Sprint 3 flags default OFF until DoD is met.
    TRACING: envBool('RESILIENCE_V1_TRACING', false),
    DEAD_LETTER: envBool('RESILIENCE_V1_DEAD_LETTER', false),
    // Sprint 4 flags default OFF; shadow mode is safe to enable once schema migration lands.
    WORKFLOW_SHADOW: envBool('RESILIENCE_V1_WORKFLOW_SHADOW', false),
    RECONCILER_V2_DRYRUN: envBool('RESILIENCE_V1_RECONCILER_V2_DRYRUN', false),
    // Step 20 — WORKFLOW_CUTOVER defaults OFF; only flip after 14-day clean dry-run.
    WORKFLOW_CUTOVER: envBool('RESILIENCE_V1_WORKFLOW_CUTOVER', false),
  };
}

// Frozen at module load. Tests that need to exercise both paths must reload
// the module after mutating process.env (jest.resetModules) — flags are not
// re-read mid-run intentionally, so a mid-flight env mutation can never split
// behaviour across a single process.
export const FLAGS: ResilienceFlags = Object.freeze(readResilienceFlags());
