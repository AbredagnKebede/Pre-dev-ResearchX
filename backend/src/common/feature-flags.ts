/**
 * Backend-side mirror of `workers/shared/src/feature-flags.ts`.
 *
 * Same env-var contract, same defaults, evaluated once at process start so
 * one ground truth governs the entire run. Kept as a parallel file (rather
 * than a cross-package import) because the backend cannot depend on the
 * workers package — they ship as separate compilation units.
 *
 * If you add a flag here, mirror it in `workers/shared/src/feature-flags.ts`
 * with the same default. The contract IS the env-var name.
 */

function envBool(name: string, defaultValue: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === null || raw === '') {
    return defaultValue;
  }
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

export interface BackendResilienceFlags {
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
  /** Step 15 — inject traceparent into BullMQ payloads at the API boundary */
  TRACING: boolean;
  /** Step 17 — retain failed jobs in dead-letter queue */
  DEAD_LETTER: boolean;
  /** Step 18 — populate research_workflow shadow row on submit */
  WORKFLOW_SHADOW: boolean;
}

export function readBackendResilienceFlags(): BackendResilienceFlags {
  return {
    ERROR_HIERARCHY: envBool('RESILIENCE_V1_ERROR_HIERARCHY', true),
    RECLAIM: envBool('RESILIENCE_V1_RECLAIM', true),
    REFINEMENT_UPSERT: envBool('RESILIENCE_V1_REFINEMENT_UPSERT', true),
    TASK_NAME_FIX: envBool('RESILIENCE_V1_TASK_NAME', true),
    SUBSTATES: envBool('RESILIENCE_V1_SUBSTATES', true),
    RECONCILER_ACT: envBool('RESILIENCE_V1_RECONCILER_ACT', true),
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
    TRACING: envBool('RESILIENCE_V1_TRACING', false),
    DEAD_LETTER: envBool('RESILIENCE_V1_DEAD_LETTER', false),
    WORKFLOW_SHADOW: envBool('RESILIENCE_V1_WORKFLOW_SHADOW', false),
  };
}

/**
 * Frozen at module load. Tests that need to exercise both paths must reload
 * the module after mutating `process.env` (jest.resetModules); flags are not
 * re-read mid-run intentionally so a mid-flight env mutation can never split
 * behaviour across a single process.
 */
export const BACKEND_FLAGS: BackendResilienceFlags = Object.freeze(
  readBackendResilienceFlags(),
);
