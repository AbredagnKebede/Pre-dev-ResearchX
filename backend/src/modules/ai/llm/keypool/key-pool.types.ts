import type { LLMProviderName } from '../types/llm.types';

export type KeyState = 'available' | 'cooling' | 'long_cool' | 'revoked';

export interface KeyLease {
  readonly provider: LLMProviderName;
  readonly keyId: string;
  readonly slot: number;
  readonly value: string;
  readonly isProbe: boolean;
  readonly leasedAt: number;
  readonly source: 'redis' | 'fail_open';
}

export type KeyOutcome =
  | { kind: 'success' }
  | { kind: 'rate_limited'; retryAfterSec?: number }
  | { kind: 'auth_failed' }
  | { kind: 'insufficient_credits' }
  | { kind: 'transient_failure' }
  | { kind: 'permanent_failure' }
  | { kind: 'probe_failed' };

export interface KeyPoolSnapshot {
  readonly provider: LLMProviderName;
  readonly total: number;
  readonly available: number;
  readonly cooling: number;
  readonly long_cool: number;
  readonly revoked: number;
}

/**
 * Per-key state detail returned by `LLMKeyPoolService.getKeyDetails`.
 *
 * `state` is the raw persisted state; `effectiveState` accounts for lazy
 * cooldown expiry (a key whose `cooldown_at` is in the past reads back as
 * `cooling` but behaves as `available` on the next lease). The admin
 * runbook displays both so operators see the actual on-disk row plus the
 * decision the lease script will make.
 */
export interface KeyDetail {
  readonly keyId: string;
  readonly state: KeyState;
  readonly effectiveState: KeyState;
  readonly cooldownRemainingSec: number;
  readonly inflight: number;
  readonly failures: number;
  readonly probeAttempts: number;
  readonly consecutive429: number;
}

/**
 * Result of a `restoreKey` call. Carries the previous state so the audit
 * trail in the admin endpoint can record what an operator just overrode.
 */
export interface KeyRestoreResult {
  readonly provider: LLMProviderName;
  readonly keyId: string;
  readonly previousState: KeyState;
  readonly restoredAt: number;
}

export interface KeyPoolMetricsLike {
  increment(
    name: string,
    labels?: Record<string, string | number | boolean | undefined>,
    value?: number,
  ): void;
  setGauge?(
    name: string,
    value: number,
    labels?: Record<string, string | number | boolean | undefined>,
  ): void;
}

export interface KeyPoolLoggerLike {
  log(message: string): void;
  warn(message: string): void;
  debug(message: string): void;
}

export interface WithKeyOptions {
  readonly model: string;
  readonly perKeyRpmCap: number;
  readonly perKeyDailyCap?: number;
  readonly maxAttempts?: number;
}
