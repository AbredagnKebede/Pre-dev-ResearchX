import { inspect } from 'util';
import { createHash } from 'crypto';
import {
  KeyPoolConfigLoader,
  type KeyPoolConfig,
  __TEST_ONLY__,
} from './key-pool.config';

const VALID_GEMINI_A = 'AIzaSyAaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPp00';
const VALID_GEMINI_B = 'AIzaSyDDifferentDifferentDifferentDifff1';
const VALID_GROQ_A = 'gsk_TestGroqKeyAaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const VALID_OPENROUTER_A = 'sk-or-v1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function sha256Prefix(value: string): string {
  return createHash('sha256')
    .update(value)
    .digest('hex')
    .slice(0, __TEST_ONLY__.KEY_ID_LENGTH);
}

function emptyEnv(
  overrides: Record<string, string | undefined> = {}
): NodeJS.ProcessEnv {
  return { ...overrides } as NodeJS.ProcessEnv;
}

describe('KeyPoolConfigLoader.load', () => {
  describe('global flags', () => {
    it('defaults LLM_KEY_POOL_ENABLED to false when the flag is unset', () => {
      const cfg = KeyPoolConfigLoader.load(emptyEnv());
      expect(cfg.enabled).toBe(false);
    });

    it.each(['1', 'true', 'TRUE', 'yes', 'on'])(
      'parses LLM_KEY_POOL_ENABLED="%s" as enabled=true',
      raw => {
        const cfg = KeyPoolConfigLoader.load(
          emptyEnv({ LLM_KEY_POOL_ENABLED: raw })
        );
        expect(cfg.enabled).toBe(true);
      }
    );

    it.each(['0', 'false', 'no', 'off', ''])(
      'parses LLM_KEY_POOL_ENABLED="%s" as enabled=false',
      raw => {
        const cfg = KeyPoolConfigLoader.load(
          emptyEnv({ LLM_KEY_POOL_ENABLED: raw })
        );
        expect(cfg.enabled).toBe(false);
      }
    );

    it('uses documented defaults when cooldown/credits/guard flags are unset', () => {
      const cfg = KeyPoolConfigLoader.load(emptyEnv());
      expect(cfg.cooldownMaxSec).toBe(300);
      expect(cfg.creditsCooldownSec).toBe(21_600);
      expect(cfg.aggregateGuard).toBe(true);
    });

    it('overrides cooldown defaults from env when valid positive integers are provided', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          LLM_KEY_COOLDOWN_MAX_SEC: '120',
          LLM_KEY_CREDITS_COOLDOWN_SEC: '3600',
          LLM_KEY_POOL_AGGREGATE_GUARD: 'false',
        })
      );
      expect(cfg.cooldownMaxSec).toBe(120);
      expect(cfg.creditsCooldownSec).toBe(3600);
      expect(cfg.aggregateGuard).toBe(false);
    });

    it.each(['0', '-5', 'abc'])(
      'throws when LLM_KEY_COOLDOWN_MAX_SEC is non-positive or non-numeric ("%s")',
      raw => {
        expect(() =>
          KeyPoolConfigLoader.load(emptyEnv({ LLM_KEY_COOLDOWN_MAX_SEC: raw }))
        ).toThrow(/LLM_KEY_COOLDOWN_MAX_SEC must be a positive integer/);
      }
    );
  });

  describe('per-provider key parsing', () => {
    it('reads the legacy GEMINI_API_KEY as slot 0', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({ GEMINI_API_KEY: VALID_GEMINI_A })
      );
      const google = cfg.providers.get('google')!;
      expect(google.keys).toHaveLength(1);
      expect(google.keys[0]!.slot).toBe(0);
      expect(google.keys[0]!.id).toBe(sha256Prefix(VALID_GEMINI_A));
    });

    it('reads GEMINI_API_KEY_1..4 as slots 1..4 alongside legacy slot 0', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GEMINI_API_KEY: VALID_GEMINI_A,
          GEMINI_API_KEY_1: VALID_GEMINI_B,
          GEMINI_API_KEY_2: 'AIzaSyCCanotherKeyCanotherKeyCanotherKey00',
          GEMINI_API_KEY_3: 'AIzaSyDDthirdKeyThirdKeyThirdKeyThirdKey00',
          GEMINI_API_KEY_4: 'AIzaSyEEfourthKeyFourthKeyFourthKeyFourthK0',
        })
      );
      const google = cfg.providers.get('google')!;
      expect(google.keys.map(k => k.slot)).toEqual([0, 1, 2, 3, 4]);
      expect(google.keys).toHaveLength(5);
    });

    it('skips empty and whitespace-only slot values without warning', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GEMINI_API_KEY: VALID_GEMINI_A,
          GEMINI_API_KEY_1: '',
          GEMINI_API_KEY_2: '   ',
          GEMINI_API_KEY_3: VALID_GEMINI_B,
        })
      );
      const google = cfg.providers.get('google')!;
      expect(google.keys.map(k => k.slot)).toEqual([0, 3]);
      expect(cfg.warnings).toEqual([]);
    });

    it('handles the actual .env shape where _3 and _4 are intentionally empty', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GEMINI_API_KEY: VALID_GEMINI_A,
          GEMINI_API_KEY_1: VALID_GEMINI_B,
          GEMINI_API_KEY_2: 'AIzaSyCCthreeFillThreeFillThreeFillThreeF0',
          GEMINI_API_KEY_3: '',
          GEMINI_API_KEY_4: '',
        })
      );
      const google = cfg.providers.get('google')!;
      expect(google.keys).toHaveLength(3);
      expect(cfg.warnings).toEqual([]);
    });

    it('emits a duplicate warning and keeps the first occurrence when two slots hold the same value', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GEMINI_API_KEY: VALID_GEMINI_A,
          GEMINI_API_KEY_2: VALID_GEMINI_A,
        })
      );
      const google = cfg.providers.get('google')!;
      expect(google.keys).toHaveLength(1);
      expect(google.keys[0]!.slot).toBe(0);
      expect(cfg.warnings).toEqual([
        expect.objectContaining({
          provider: 'google',
          slot: 2,
          envVar: 'GEMINI_API_KEY_2',
          reason: 'duplicate',
        }),
      ]);
    });

    it('produces a stable 8-char sha256-prefix key_id for the same raw value across loads', () => {
      const first = KeyPoolConfigLoader.load(
        emptyEnv({ GEMINI_API_KEY: VALID_GEMINI_A })
      );
      const second = KeyPoolConfigLoader.load(
        emptyEnv({ GEMINI_API_KEY: VALID_GEMINI_A })
      );
      expect(first.providers.get('google')!.keys[0]!.id).toBe(
        second.providers.get('google')!.keys[0]!.id
      );
      expect(first.providers.get('google')!.keys[0]!.id).toHaveLength(8);
    });

    it('returns 0 keys for a provider with no env vars set', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({ GEMINI_API_KEY: VALID_GEMINI_A })
      );
      expect(cfg.providers.get('groq')!.keys).toHaveLength(0);
      expect(cfg.providers.get('openrouter')!.keys).toHaveLength(0);
    });

    it('parses Groq and OpenRouter slots using their own env prefixes', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GROQ_API_KEY: VALID_GROQ_A,
          GROQ_API_KEY_1: 'gsk_secondGroqKeyKeyKeyKeyKeyKeyKeyKeyKey0',
          OPENROUTER_API_KEY: VALID_OPENROUTER_A,
          OPENROUTER_API_KEY_3: 'sk-or-v1-fourthSlotFourthSlotFourthSlotFourth',
        })
      );
      expect(cfg.providers.get('groq')!.keys.map(k => k.slot)).toEqual([0, 1]);
      expect(cfg.providers.get('openrouter')!.keys.map(k => k.slot)).toEqual([
        0, 3,
      ]);
    });
  });

  describe('format validation (warn-and-skip, not throw)', () => {
    it('warns on a Gemini value that does not start with AIzaSy and skips it', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GEMINI_API_KEY: VALID_GEMINI_A,
          GEMINI_API_KEY_1: 'sk-or-v1-wrongProviderPastedIntoGeminiSlotxx',
        })
      );
      const google = cfg.providers.get('google')!;
      expect(google.keys).toHaveLength(1);
      expect(cfg.warnings).toEqual([
        expect.objectContaining({
          provider: 'google',
          slot: 1,
          envVar: 'GEMINI_API_KEY_1',
          reason: 'bad_prefix',
        }),
      ]);
    });

    it('warns on a Groq value missing the gsk_ prefix and skips it', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GROQ_API_KEY: 'AIzaSyOopsThisIsGeminiButInTheGroqSlotxxx00',
        })
      );
      expect(cfg.providers.get('groq')!.keys).toHaveLength(0);
      expect(cfg.warnings).toEqual([
        expect.objectContaining({
          provider: 'groq',
          slot: 0,
          envVar: 'GROQ_API_KEY',
          reason: 'bad_prefix',
        }),
      ]);
    });

    it('warns on an OpenRouter value missing the sk-or-v1- prefix and skips it', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          OPENROUTER_API_KEY: 'gsk_groqKeyInOpenRouterSlotKeyKeyKeyKeyKeyK',
        })
      );
      expect(cfg.providers.get('openrouter')!.keys).toHaveLength(0);
      expect(cfg.warnings).toEqual([
        expect.objectContaining({
          provider: 'openrouter',
          slot: 0,
          envVar: 'OPENROUTER_API_KEY',
          reason: 'bad_prefix',
        }),
      ]);
    });

    it('warns on a too-short key and skips it', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({ GEMINI_API_KEY: 'AIzaSyShort' })
      );
      expect(cfg.providers.get('google')!.keys).toHaveLength(0);
      expect(cfg.warnings).toEqual([
        expect.objectContaining({
          provider: 'google',
          slot: 0,
          envVar: 'GEMINI_API_KEY',
          reason: 'too_short',
        }),
      ]);
    });

    it('a single bad slot never disables the rest of the pool (slot independence)', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GEMINI_API_KEY: VALID_GEMINI_A,
          GEMINI_API_KEY_1: 'too-short',
          GEMINI_API_KEY_2: VALID_GEMINI_B,
        })
      );
      const google = cfg.providers.get('google')!;
      expect(google.keys.map(k => k.slot)).toEqual([0, 2]);
      expect(cfg.warnings).toHaveLength(1);
    });
  });

  describe('KeyDescriptor secrecy contract', () => {
    let cfg: KeyPoolConfig;
    beforeEach(() => {
      cfg = KeyPoolConfigLoader.load(
        emptyEnv({ GEMINI_API_KEY: VALID_GEMINI_A })
      );
    });

    it('exposes value as a property for the SDK call site (intentional)', () => {
      const key = cfg.providers.get('google')!.keys[0]!;
      expect(key.value).toBe(VALID_GEMINI_A);
    });

    it('redacts value when serialised via JSON.stringify', () => {
      const key = cfg.providers.get('google')!.keys[0]!;
      const json = JSON.parse(JSON.stringify(key));
      expect(json.value).toBe('[REDACTED]');
      expect(json.id).toBe(sha256Prefix(VALID_GEMINI_A));
    });

    it('redacts value when formatted via util.inspect', () => {
      const key = cfg.providers.get('google')!.keys[0]!;
      const text = inspect(key);
      expect(text).not.toContain(VALID_GEMINI_A);
      expect(text).toContain('[REDACTED]');
      expect(text).toContain('slot: 0');
    });

    it('is frozen so consumers cannot mutate slot or id post-load', () => {
      const key = cfg.providers.get('google')!.keys[0]!;
      expect(Object.isFrozen(key)).toBe(true);
    });
  });

  describe('summaries (log-safe boot output)', () => {
    it('producer-level summary never contains raw key material', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GEMINI_API_KEY: VALID_GEMINI_A,
          GROQ_API_KEY: VALID_GROQ_A,
        })
      );
      const summary = cfg.summary();
      expect(summary).not.toContain(VALID_GEMINI_A);
      expect(summary).not.toContain(VALID_GROQ_A);
      expect(summary).toContain('google');
      expect(summary).toContain('groq');
      expect(summary).toContain('enabled=false');
    });

    it('per-provider summary shows slot→key_id mapping but no raw values', () => {
      const cfg = KeyPoolConfigLoader.load(
        emptyEnv({
          GEMINI_API_KEY: VALID_GEMINI_A,
          GEMINI_API_KEY_2: VALID_GEMINI_B,
        })
      );
      const summary = cfg.providers.get('google')!.summary();
      expect(summary).toContain(`slot0=${sha256Prefix(VALID_GEMINI_A)}`);
      expect(summary).toContain(`slot2=${sha256Prefix(VALID_GEMINI_B)}`);
      expect(summary).not.toContain(VALID_GEMINI_A);
      expect(summary).not.toContain(VALID_GEMINI_B);
    });

    it('reports 0 keys when nothing is configured', () => {
      const cfg = KeyPoolConfigLoader.load(emptyEnv());
      expect(cfg.providers.get('google')!.summary()).toBe('google: 0 keys');
    });
  });

  describe('purity', () => {
    it('does not mutate the input env object', () => {
      const env = emptyEnv({
        GEMINI_API_KEY: VALID_GEMINI_A,
        LLM_KEY_POOL_ENABLED: 'true',
      });
      const snapshot = JSON.stringify(env);
      KeyPoolConfigLoader.load(env);
      expect(JSON.stringify(env)).toBe(snapshot);
    });

    it('returns equivalent results for two calls with the same env', () => {
      const env = emptyEnv({
        GEMINI_API_KEY: VALID_GEMINI_A,
        GROQ_API_KEY: VALID_GROQ_A,
        LLM_KEY_POOL_ENABLED: 'true',
      });
      const a = KeyPoolConfigLoader.load(env);
      const b = KeyPoolConfigLoader.load(env);
      expect(a.summary()).toBe(b.summary());
      expect(a.providers.get('google')!.keys[0]!.id).toBe(
        b.providers.get('google')!.keys[0]!.id
      );
    });
  });
});
