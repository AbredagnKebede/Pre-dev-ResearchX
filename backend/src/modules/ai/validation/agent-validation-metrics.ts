import { Logger } from '@nestjs/common';

/**
 * Tiny in-process counter shim for backend-side validation telemetry.
 *
 * Workers have a richer `MetricsCollector` in `workers/shared/metrics`. Backend
 * code (which compiles independently and may run in-API or in-worker via path
 * alias) needs a lightweight equivalent that works without dragging the worker
 * package or a Prometheus client into the API. This shim is intentionally
 * minimal — it logs and accumulates, and will be replaced by the Step 15
 * OpenTelemetry adapter when that ships.
 *
 * Used by `BaseExpertAgent` and `ProjectManagerAIService` to emit:
 *   - `zod_validation_failed_total{agent,mode}`        (Step 9 §7.4 / §11.4)
 *   - `zod_vs_validateResponse_disagreement_total{}`   (Stage 9b DoD)
 *   - `coverage_gap_total{stage,count}`                (Step 11)
 *   - `agent_skew_warning_total{agent}`                (Step 11 §11.6)
 *   - `pm_unauthorized_agent_total{agent,replacement,tier}` (Step 6)
 *
 * Contract: increment-only counters, no decay. Tests can assert via `snapshot()`.
 */
class AgentValidationMetrics {
  private readonly logger = new Logger(AgentValidationMetrics.name);
  private readonly counters = new Map<string, number>();

  recordZodFailure(agentId: string, mode: 'warn' | 'stage_3'): void {
    const key = `zod_validation_failed_total{agent="${agentId}",mode="${mode}"}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
  }

  recordDisagreement(
    agentId: string,
    detail: { zodValid: boolean; legacyValid: boolean }
  ): void {
    const key = `zod_vs_validateResponse_disagreement_total{agent="${agentId}",zod_valid="${detail.zodValid}",legacy_valid="${detail.legacyValid}"}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
    this.logger.debug(`Validation disagreement recorded for ${agentId}`);
  }

  /**
   * Step 11 — count coverage gaps observed at each stage of the policy.
   * `stage = before_repair` indicates the LLM's first response missed tags;
   * `stage = after_repair` indicates the bounded re-prompt also failed and
   * we had to inject backup-agent templates. Persistent `after_repair > 0`
   * is a strong signal that the PM AI prompt or model is degraded.
   */
  recordCoverageGap(
    stage: 'before_repair' | 'after_repair',
    missingCount: number
  ): void {
    const key = `coverage_gap_total{stage="${stage}"}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + missingCount);
  }

  /**
   * Step 11 — single agent owning >50% of decomposition tasks. This is the
   * "everything routed to backup" silent failure pattern v0 surfaced.
   */
  recordAgentSkew(agentId: string, share: number): void {
    const key = `agent_skew_warning_total{agent="${agentId}"}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
    this.logger.debug(
      `Agent skew metric for ${agentId} (share=${share.toFixed(2)})`
    );
  }

  /**
   * Step 6 — the PM LLM should never see unauthorized agents, but this metric
   * records any hallucinated or stale unauthorized assignment that deterministic
   * post-processing had to rewrite before task persistence.
   */
  recordUnauthorizedPmAgent(
    agentId: string,
    replacementAgentId: string,
    tier: string
  ): void {
    const key = `pm_unauthorized_agent_total{agent="${agentId}",replacement="${replacementAgentId}",tier="${tier}"}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
  }

  snapshot(): Record<string, number> {
    return Object.fromEntries(this.counters);
  }

  /** Test-only: reset between specs to avoid cross-test pollution. */
  resetForTest(): void {
    this.counters.clear();
  }
}

export const agentValidationMetrics = new AgentValidationMetrics();
