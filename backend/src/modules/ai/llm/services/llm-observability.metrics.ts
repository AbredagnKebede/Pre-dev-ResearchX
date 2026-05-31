import type { LLMProviderName } from '../types/llm.types';

export interface LLMAdapterMetrics {
  increment(
    name: string,
    labels?: Record<string, string | number | boolean | undefined>,
    value?: number
  ): void;
  setGauge?(
    name: string,
    value: number,
    labels?: Record<string, string | number | boolean | undefined>
  ): void;
}

export type LLMProviderMetricReason =
  | 'rate_limit'
  | 'timeout'
  | 'service_unavailable'
  | 'resource_limit'
  | 'provider_validation'
  | 'all_providers_failed'
  | 'output_validation'
  | 'budget_exceeded'
  | 'permanent'
  | 'provider_error'
  | 'unknown';

export type LLMProviderSkipReason =
  | 'circuit_open'
  | 'provider_unavailable'
  | 'no_model'
  | 'policy_denied'
  | 'capability_unsupported'
  | 'embedding_unsupported';

export function resolveLLMMetricErrorReason(error: Error): string {
  const coded = error as Error & { code?: unknown };
  const marker =
    `${error.name} ${String(coded.code ?? '')} ${error.message}`.toLowerCase();
  const errorName = error.name.toLowerCase();

  if (
    marker.includes('rate_limit') ||
    marker.includes('rate limit') ||
    marker.includes('429')
  ) {
    return 'rate_limit';
  }
  if (marker.includes('timeout') || marker.includes('timed out')) {
    return 'timeout';
  }
  if (
    marker.includes('serviceunavailable') ||
    marker.includes('unavailable') ||
    marker.includes('503')
  ) {
    return 'service_unavailable';
  }
  if (
    marker.includes('resourcelimit') ||
    marker.includes('resource limit') ||
    marker.includes('quota')
  ) {
    return 'resource_limit';
  }
  if (marker.includes('allprovidersfailed')) {
    return 'all_providers_failed';
  }
  if (
    errorName.includes('outputvalidation') ||
    errorName.includes('schemavalidation') ||
    marker.includes('output validation') ||
    marker.includes('schema validation') ||
    marker.includes('json parse')
  ) {
    return 'output_validation';
  }
  if (
    errorName.includes('providervalidation') ||
    marker.includes('provider validation')
  ) {
    return 'provider_validation';
  }
  if (marker.includes('budget')) {
    return 'budget_exceeded';
  }
  if (marker.includes('permanent')) {
    return 'permanent';
  }
  if (marker.includes('provider')) {
    return 'provider_error';
  }
  return 'unknown';
}

export function getNextProviderForFailover(
  providersToTry: LLMProviderName[],
  currentProvider: LLMProviderName
): LLMProviderName | undefined {
  const currentIndex = providersToTry.indexOf(currentProvider);
  return currentIndex >= 0 ? providersToTry[currentIndex + 1] : undefined;
}

export function recordProviderFailover(
  metrics: LLMAdapterMetrics | undefined,
  args: {
    providersToTry: LLMProviderName[];
    fromProvider: LLMProviderName;
    primaryProvider: LLMProviderName;
    error: Error;
  }
): void {
  metrics?.increment('llm_provider_failover_total', {
    from_provider: args.fromProvider,
    to_provider:
      getNextProviderForFailover(args.providersToTry, args.fromProvider) ??
      'none',
    primary_provider: args.primaryProvider,
    reason: resolveLLMMetricErrorReason(args.error),
  });
}

export function recordProviderFallbackUsed(
  metrics: LLMAdapterMetrics | undefined,
  args: {
    primaryProvider: LLMProviderName;
    provider: LLMProviderName;
  }
): void {
  metrics?.increment('llm_provider_fallback_used_total', {
    primary_provider: args.primaryProvider,
    provider: args.provider,
  });
}

export function recordProviderSkipped(
  metrics: LLMAdapterMetrics | undefined,
  args: {
    providersToTry: LLMProviderName[];
    provider: LLMProviderName;
    primaryProvider: LLMProviderName;
    reason: LLMProviderSkipReason;
  }
): void {
  metrics?.increment('llm_provider_skipped_total', {
    provider: args.provider,
    to_provider:
      getNextProviderForFailover(args.providersToTry, args.provider) ?? 'none',
    primary_provider: args.primaryProvider,
    reason: args.reason,
  });
}
