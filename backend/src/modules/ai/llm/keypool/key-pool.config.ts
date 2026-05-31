import { createHash } from 'crypto';
import { inspect } from 'util';
import type { LLMProviderName } from '../types/llm.types';

/**
 * Provider-agnostic API key rotation config loader.
 *
 * Reads the existing `.env` slot scheme:
 *   - slot 0: legacy `{PROVIDER}_API_KEY` (preserved for single-key rollback)
 *   - slots 1–4: `{PROVIDER}_API_KEY_1` .. `{PROVIDER}_API_KEY_4`
 *
 * Per the multi-key rotation architecture (see
 * `docs/explanation_only/multi-key-rotation-architecture.md`):
 *   - The loader is intentionally framework-free (no NestJS dependency) so it
 *     can be reused from the worker container without going through DI.
 *   - Validation surfaces format issues as warnings rather than throwing so a
 *     single bad slot does not take the entire pool down at boot. Strict mode
 *     is reserved for a future flag once we have soak data on false positives.
 *   - Raw key values must never appear in logs, errors, or JSON serialisation;
 *     `KeyDescriptor` overrides `util.inspect.custom` and `toJSON` accordingly.
 */

const SLOT_COUNT = 5;
const MIN_KEY_LENGTH = 20;
const KEY_ID_LENGTH = 8;

const DEFAULT_COOLDOWN_MAX_SEC = 300;
const DEFAULT_CREDITS_COOLDOWN_SEC = 21_600;
const DEFAULT_AGGREGATE_GUARD = true;

const POOL_PROVIDERS: ReadonlyArray<LLMProviderName> = [
  'google',
  'groq',
  'openrouter',
];

const ENV_PREFIX_BY_PROVIDER: Readonly<
  Record<LLMProviderName, string | undefined>
> = {
  google: 'GEMINI_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  openai: undefined,
  anthropic: undefined,
};

/**
 * Format sentinels are intentionally permissive: prefix match plus a minimum
 * length. Provider key formats evolve; we want to flag obvious paste errors
 * (e.g. an OpenRouter key pasted into the Gemini slot) without breaking when
 * the provider lengthens its keys.
 */
const FORMAT_PREFIX_BY_PROVIDER: Readonly<
  Record<LLMProviderName, string | undefined>
> = {
  google: 'AIzaSy',
  groq: 'gsk_',
  openrouter: 'sk-or-v1-',
  openai: undefined,
  anthropic: undefined,
};

export interface KeyDescriptor {
  readonly id: string;
  readonly slot: number;
  readonly provider: LLMProviderName;
  readonly value: string;
}

export interface KeyPoolValidationWarning {
  readonly provider: LLMProviderName;
  readonly slot: number;
  readonly envVar: string;
  readonly reason:
    | 'too_short'
    | 'bad_prefix'
    | 'duplicate'
    | 'missing_prefix_check';
}

export interface ProviderKeyPoolConfig {
  readonly provider: LLMProviderName;
  readonly keys: ReadonlyArray<KeyDescriptor>;
  /**
   * `summary()` produces a single log-safe line for boot diagnostics. The raw
   * key values are intentionally absent — only count and id prefixes appear.
   */
  summary(): string;
}

export interface KeyPoolConfig {
  readonly enabled: boolean;
  readonly cooldownMaxSec: number;
  readonly creditsCooldownSec: number;
  readonly aggregateGuard: boolean;
  readonly providers: ReadonlyMap<LLMProviderName, ProviderKeyPoolConfig>;
  readonly warnings: ReadonlyArray<KeyPoolValidationWarning>;
  summary(): string;
}

/**
 * Build a descriptor whose `value` is non-enumerable in JSON and inspection
 * output. We still need direct access for the SDK call site, so the property
 * exists — but accidental `console.log(descriptor)` and `JSON.stringify(...)`
 * will not leak the secret. This is the same defence-in-depth pattern used by
 * Node's own `URL` for passwords.
 */
function buildDescriptor(
  provider: LLMProviderName,
  slot: number,
  value: string
): KeyDescriptor {
  const id = sha256Prefix(value);
  const descriptor: KeyDescriptor = {
    id,
    slot,
    provider,
    value,
  };
  Object.defineProperty(descriptor, 'toJSON', {
    value: () => ({ id, slot, provider, value: '[REDACTED]' }),
    enumerable: false,
  });
  Object.defineProperty(descriptor, inspect.custom, {
    value: () =>
      `KeyDescriptor { provider: '${provider}', slot: ${slot}, id: '${id}', value: '[REDACTED]' }`,
    enumerable: false,
  });
  return Object.freeze(descriptor);
}

function sha256Prefix(value: string): string {
  return createHash('sha256')
    .update(value)
    .digest('hex')
    .slice(0, KEY_ID_LENGTH);
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(normalized);
}

function parsePositiveInteger(
  raw: string | undefined,
  fallback: number,
  envName: string
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${envName} must be a positive integer, got "${raw}"`);
  }
  return parsed;
}

function envVarFor(prefix: string, slot: number): string {
  return slot === 0 ? prefix : `${prefix}_${slot}`;
}

function loadProvider(
  provider: LLMProviderName,
  env: NodeJS.ProcessEnv,
  warnings: KeyPoolValidationWarning[]
): ProviderKeyPoolConfig {
  const envPrefix = ENV_PREFIX_BY_PROVIDER[provider];
  if (!envPrefix) {
    return {
      provider,
      keys: [],
      summary: () => `${provider}: 0 keys (provider not in pool)`,
    };
  }

  const formatPrefix = FORMAT_PREFIX_BY_PROVIDER[provider];
  const seenValues = new Set<string>();
  const keys: KeyDescriptor[] = [];

  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    const envVar = envVarFor(envPrefix, slot);
    const raw = env[envVar];
    if (raw === undefined) continue;

    const value = raw.trim();
    if (value === '') continue;

    if (value.length < MIN_KEY_LENGTH) {
      warnings.push({ provider, slot, envVar, reason: 'too_short' });
      continue;
    }

    if (formatPrefix && !value.startsWith(formatPrefix)) {
      warnings.push({ provider, slot, envVar, reason: 'bad_prefix' });
      continue;
    }

    if (seenValues.has(value)) {
      warnings.push({ provider, slot, envVar, reason: 'duplicate' });
      continue;
    }
    seenValues.add(value);

    keys.push(buildDescriptor(provider, slot, value));
  }

  return {
    provider,
    keys,
    summary: () => {
      if (keys.length === 0) {
        return `${provider}: 0 keys`;
      }
      const ids = keys.map(k => `slot${k.slot}=${k.id}`).join(', ');
      return `${provider}: ${keys.length} key(s) [${ids}]`;
    },
  };
}

export class KeyPoolConfigLoader {
  /**
   * Load the entire key pool configuration from a process-env-shaped object.
   *
   * The loader is pure: same input → same output, no side effects, no logging.
   * The caller decides how to surface `warnings` (boot log, metrics counter,
   * Sentry breadcrumb, etc.) — see PR 3 wiring for the production glue.
   */
  static load(env: NodeJS.ProcessEnv = process.env): KeyPoolConfig {
    const enabled = parseBoolean(env.LLM_KEY_POOL_ENABLED, false);
    const cooldownMaxSec = parsePositiveInteger(
      env.LLM_KEY_COOLDOWN_MAX_SEC,
      DEFAULT_COOLDOWN_MAX_SEC,
      'LLM_KEY_COOLDOWN_MAX_SEC'
    );
    const creditsCooldownSec = parsePositiveInteger(
      env.LLM_KEY_CREDITS_COOLDOWN_SEC,
      DEFAULT_CREDITS_COOLDOWN_SEC,
      'LLM_KEY_CREDITS_COOLDOWN_SEC'
    );
    const aggregateGuard = parseBoolean(
      env.LLM_KEY_POOL_AGGREGATE_GUARD,
      DEFAULT_AGGREGATE_GUARD
    );

    const warnings: KeyPoolValidationWarning[] = [];
    const providers = new Map<LLMProviderName, ProviderKeyPoolConfig>();
    for (const provider of POOL_PROVIDERS) {
      providers.set(provider, loadProvider(provider, env, warnings));
    }

    return {
      enabled,
      cooldownMaxSec,
      creditsCooldownSec,
      aggregateGuard,
      providers,
      warnings,
      summary: () => {
        const parts = POOL_PROVIDERS.map(p => providers.get(p)!.summary()).join(
          ' | '
        );
        return `KeyPool enabled=${enabled} cooldownMax=${cooldownMaxSec}s creditsCool=${creditsCooldownSec}s aggregateGuard=${aggregateGuard} | ${parts}`;
      },
    };
  }
}

export const __TEST_ONLY__ = {
  SLOT_COUNT,
  MIN_KEY_LENGTH,
  KEY_ID_LENGTH,
  POOL_PROVIDERS,
  ENV_PREFIX_BY_PROVIDER,
  FORMAT_PREFIX_BY_PROVIDER,
};
