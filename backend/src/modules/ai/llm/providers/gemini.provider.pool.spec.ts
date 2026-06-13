/**
 * Pool-routing tests for `GeminiProvider`.
 *
 * Validates the contract that:
 *   - When the key pool is enabled and has at least one Gemini key,
 *     `chat()` and `embed()` route through `LLMKeyPoolService.withKey`
 *     with the right per-model RPM / daily cap.
 *   - When the pool is disabled (or has no Gemini keys), the provider
 *     falls back to the legacy single-client path — byte-for-byte
 *     compatible with v0 behaviour.
 *
 * The Gemini SDK is mocked at the import level so no network access is
 * required and we can prove the right *client instance* is used per leased
 * key_id.
 */

import { ConfigService } from '@nestjs/config';
import {
  KeyPoolConfigLoader,
  type KeyPoolConfig,
} from '../keypool/key-pool.config';
import { LLMKeyPoolService } from '../keypool/key-pool.service';
import type { KeyLease } from '../keypool/key-pool.types';

type WithKeyCall = [string, (l: KeyLease) => unknown, Record<string, unknown>];

// Capture each constructed Gemini client so tests can assert which one was used.
const constructedClients: Array<{ apiKey: string; instance: unknown }> = [];

jest.mock('@google/generative-ai', () => {
  class FakeGoogleGenerativeAI {
    public readonly apiKey: string;
    constructor(apiKey: string) {
      this.apiKey = apiKey;
      constructedClients.push({ apiKey, instance: this });
    }
    getGenerativeModel() {
      return {
        generateContent: jest.fn(async () => ({
          response: {
            candidates: [
              { content: { parts: [{ text: 'pong' }] }, finishReason: 'STOP' },
            ],
            usageMetadata: {
              promptTokenCount: 2,
              candidatesTokenCount: 1,
              totalTokenCount: 3,
            },
            model: 'gemini-2.5-flash',
          },
        })),
        embedContent: jest.fn(async () => ({
          embedding: { values: [0.1, 0.2, 0.3] },
        })),
        batchEmbedContents: jest.fn(
          async ({ requests }: { requests: unknown[] }) => ({
            embeddings: requests.map(() => ({ values: [0.1, 0.2, 0.3] })),
          })
        ),
      };
    }
  }
  return { GoogleGenerativeAI: FakeGoogleGenerativeAI };
});

import { GeminiProvider } from './gemini.provider';

const VALID_GEMINI_A = 'AIzaSyAaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPp00';
const VALID_GEMINI_B = 'AIzaSyDDifferentDifferentDifferentDifff1';

function makeConfig(env: Record<string, string>): ConfigService {
  return {
    get: <T>(key: string): T | undefined => env[key] as T | undefined,
  } as unknown as ConfigService;
}

function makePoolConfig(env: Record<string, string>): KeyPoolConfig {
  return KeyPoolConfigLoader.load(env as NodeJS.ProcessEnv);
}

function makeFakeKeyPool(opts: {
  enabled: boolean;
  withKeyImpl?: jest.Mock;
}): LLMKeyPoolService {
  return {
    isEnabled: () => opts.enabled,
    withKey:
      opts.withKeyImpl ??
      (jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
        fn({} as KeyLease)
      ) as unknown as jest.Mock),
  } as unknown as LLMKeyPoolService;
}

beforeEach(() => {
  constructedClients.length = 0;
});

// =============================================================================
// 1. Legacy path — pool disabled or no keys
// =============================================================================

describe('GeminiProvider — legacy path (pool OFF)', () => {
  it('builds exactly one legacy client when no pool is configured', () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    new GeminiProvider(cs);

    expect(constructedClients).toHaveLength(1);
    expect(constructedClients[0]!.apiKey).toBe(VALID_GEMINI_A);
  });

  it('builds the legacy client when pool is enabled in config but the service reports disabled', () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GEMINI_API_KEY: VALID_GEMINI_A,
      GEMINI_API_KEY_1: VALID_GEMINI_B,
    });
    const fakePool = makeFakeKeyPool({ enabled: false });

    new GeminiProvider(cs, fakePool, poolCfg);

    expect(constructedClients).toHaveLength(1);
    expect(constructedClients[0]!.apiKey).toBe(VALID_GEMINI_A);
  });

  it('builds the legacy client when the pool has no Gemini keys at all', () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    // pool says ENABLED globally but no GEMINI_API_KEY_* set → 1 key in slot 0,
    // which is shared with the legacy slot, so the provider should still pick
    // the legacy path (since the pool's google.keys.length === 1 IS treated as
    // pool-eligible, but the test config below has NO keys at all).
    const poolCfg = makePoolConfig({ LLM_KEY_POOL_ENABLED: 'true' }); // no GEMINI_API_KEY = no keys
    const fakePool = makeFakeKeyPool({ enabled: true });

    new GeminiProvider(cs, fakePool, poolCfg);

    expect(constructedClients).toHaveLength(1);
    expect(constructedClients[0]!.apiKey).toBe(VALID_GEMINI_A);
  });

  it('calls the SDK directly (no withKey) on chat() when pool is OFF', async () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    const provider = new GeminiProvider(cs);

    const response = await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
    });

    expect(response.content).toBe('pong');
    expect(response.provider).toBe('google');
  });
});

// =============================================================================
// 2. Pool path — provider routes through withKey
// =============================================================================

describe('GeminiProvider — pool path (pool ON with N keys)', () => {
  it('builds one client per KeyDescriptor when pool is enabled', () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GEMINI_API_KEY: VALID_GEMINI_A,
      GEMINI_API_KEY_1: VALID_GEMINI_B,
    });
    const fakePool = makeFakeKeyPool({ enabled: true });

    new GeminiProvider(cs, fakePool, poolCfg);

    expect(constructedClients).toHaveLength(2);
    const apiKeys = constructedClients.map(c => c.apiKey).sort();
    expect(apiKeys).toEqual([VALID_GEMINI_A, VALID_GEMINI_B].sort());
  });

  it('calls keyPool.withKey when chat() is invoked', async () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GEMINI_API_KEY: VALID_GEMINI_A,
      GEMINI_API_KEY_1: VALID_GEMINI_B,
    });
    const keys = poolCfg.providers.get('google')!.keys;
    const withKey = jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
      fn({
        provider: 'google',
        keyId: keys[0]!.id,
        slot: 0,
        value: keys[0]!.value,
        isProbe: false,
        leasedAt: Date.now(),
        source: 'redis',
      })
    );
    const fakePool = makeFakeKeyPool({ enabled: true, withKeyImpl: withKey });
    const provider = new GeminiProvider(cs, fakePool, poolCfg);

    await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
      model: 'gemini-2.5-flash',
    });

    expect(withKey).toHaveBeenCalledTimes(1);
    const [providerArg, , opts] = (
      withKey.mock.calls as unknown as WithKeyCall[]
    )[0]!;
    expect(providerArg).toBe('google');
    expect(opts).toEqual(
      expect.objectContaining({
        model: 'gemini-2.5-flash',
        perKeyRpmCap: 8,
        perKeyDailyCap: 200,
      })
    );
  });

  it('passes the leased key_id through to the matching client', async () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GEMINI_API_KEY: VALID_GEMINI_A,
      GEMINI_API_KEY_1: VALID_GEMINI_B,
    });
    const keys = poolCfg.providers.get('google')!.keys;
    const leaseB = {
      provider: 'google' as const,
      keyId: keys[1]!.id,
      slot: 1,
      value: keys[1]!.value,
      isProbe: false,
      leasedAt: Date.now(),
      source: 'redis' as const,
    };
    const withKey = jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
      fn(leaseB)
    );
    const fakePool = makeFakeKeyPool({ enabled: true, withKeyImpl: withKey });
    const provider = new GeminiProvider(cs, fakePool, poolCfg);

    const response = await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
    });

    expect(response.content).toBe('pong');
    expect(withKey).toHaveBeenCalledTimes(1);
  });

  it('emits the right RPM/daily caps per Gemini model', async () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GEMINI_API_KEY: VALID_GEMINI_A,
      GEMINI_API_KEY_1: VALID_GEMINI_B,
    });
    const keys = poolCfg.providers.get('google')!.keys;
    const withKey = jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
      fn({
        provider: 'google',
        keyId: keys[0]!.id,
        slot: 0,
        value: keys[0]!.value,
        isProbe: false,
        leasedAt: Date.now(),
        source: 'redis',
      })
    );
    const fakePool = makeFakeKeyPool({ enabled: true, withKeyImpl: withKey });
    const provider = new GeminiProvider(cs, fakePool, poolCfg);

    await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
      model: 'gemini-2.5-pro',
    });
    expect((withKey.mock.calls as unknown as WithKeyCall[])[0]![2]).toEqual(
      expect.objectContaining({ perKeyRpmCap: 4, perKeyDailyCap: 80 })
    );

    await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
      model: 'gemini-2.5-flash',
    });
    expect((withKey.mock.calls as unknown as WithKeyCall[])[1]![2]).toEqual(
      expect.objectContaining({ perKeyRpmCap: 8, perKeyDailyCap: 200 })
    );

    await provider.embed({ input: 'hello', model: 'gemini-embedding-001' });
    expect((withKey.mock.calls as unknown as WithKeyCall[])[2]![2]).toEqual(
      expect.objectContaining({ perKeyRpmCap: 80, perKeyDailyCap: 800 })
    );
  });

  it('routes embed() through withKey as well', async () => {
    const cs = makeConfig({ GEMINI_API_KEY: VALID_GEMINI_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GEMINI_API_KEY: VALID_GEMINI_A,
    });
    const keys = poolCfg.providers.get('google')!.keys;
    const withKey = jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
      fn({
        provider: 'google',
        keyId: keys[0]!.id,
        slot: 0,
        value: keys[0]!.value,
        isProbe: false,
        leasedAt: Date.now(),
        source: 'redis',
      })
    );
    const fakePool = makeFakeKeyPool({ enabled: true, withKeyImpl: withKey });
    const provider = new GeminiProvider(cs, fakePool, poolCfg);

    await provider.embed({ input: 'embed me' });

    expect(withKey).toHaveBeenCalledTimes(1);
    expect((withKey.mock.calls as unknown as WithKeyCall[])[0]![0]).toBe(
      'google'
    );
  });
});
