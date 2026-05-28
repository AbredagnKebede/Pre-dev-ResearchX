export const LIVENESS_STATUS = 'ok' as const;

export const READINESS_STATUS = {
  READY: 'ready',
  NOT_READY: 'not ready',
} as const;
export type ReadinessStatus =
  (typeof READINESS_STATUS)[keyof typeof READINESS_STATUS];

export const DEPENDENCY_STATUS = {
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
} as const;
export type DependencyStatus =
  (typeof DEPENDENCY_STATUS)[keyof typeof DEPENDENCY_STATUS];

/**
 * Upper bound for a single dependency probe. A hung (as opposed to down)
 * dependency must fast-fail so it cannot pin a request handler or outlive the
 * orchestrator's own probe deadline. Kept below typical k8s `timeoutSeconds`.
 */
export const READINESS_PROBE_TIMEOUT_MS = 2000;
