/**
 * Pool-routing tests for `GroqProvider`. Same structure as the Gemini spec —
 * see that file for the rationale around mocking the SDK and the
 * legacy-vs-pool path contract.
 */

import { ConfigService } from '@nestjs/config';
import {
  KeyPoolConfigLoader,
  type KeyPoolConfig,
} from '../keypool/key-pool.config';
import { LLMKeyPoolService } from '../keypool/key-pool.service';
import type { KeyLease } from '../keypool/key-pool.types';

const constructedClients: Array<{ apiKey: string; baseURL?: string }> = [];

jest.mock('openai', () => {
  return jest
    .fn()
    .mockImplementation((opts: { apiKey: string; baseURL?: string }) => {
      constructedClients.push({ apiKey: opts.apiKey, baseURL: opts.baseURL });
      return {
        apiKey: opts.apiKey,
        baseURL: opts.baseURL,
        chat: {
          completions: {
            create: jest.fn(async () => ({
              choices: [
                {
                  message: { content: 'pong' },
                  finish_reason: 'stop',
                },
              ],
              model: 'llama-3.1-8b-instant',
              usage: {
                prompt_tokens: 2,
                completion_tokens: 1,
                total_tokens: 3,
              },
            })),
          },
        },
      };
    });
});

import { GroqProvider } from './groq.provider';

const VALID_GROQ_A = 'gsk_AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPp00000';
const VALID_GROQ_B = 'gsk_DifferentDifferentDifferentDifferentff';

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
    withKey: opts.withKeyImpl ?? jest.fn(async (_p, fn) => fn({} as KeyLease)),
  } as unknown as LLMKeyPoolService;
}

beforeEach(() => {
  constructedClients.length = 0;
});

describe('GroqProvider — legacy path (pool OFF)', () => {
  it('builds exactly one legacy client when no pool is configured', () => {
    const cs = makeConfig({ GROQ_API_KEY: VALID_GROQ_A });
    new GroqProvider(cs);

    expect(constructedClients).toHaveLength(1);
    expect(constructedClients[0]!.apiKey).toBe(VALID_GROQ_A);
    expect(constructedClients[0]!.baseURL).toBe(
      'https://api.groq.com/openai/v1'
    );
  });

  it('does not call withKey on chat() when pool is OFF', async () => {
    const cs = makeConfig({ GROQ_API_KEY: VALID_GROQ_A });
    const withKey = jest.fn();
    const fakePool = makeFakeKeyPool({ enabled: false, withKeyImpl: withKey });

    const provider = new GroqProvider(cs, fakePool);
    const response = await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
    });

    expect(withKey).not.toHaveBeenCalled();
    expect(response.content).toBe('pong');
  });
});

describe('GroqProvider — pool path (pool ON with N keys)', () => {
  it('builds one OpenAI client per KeyDescriptor', () => {
    const cs = makeConfig({ GROQ_API_KEY: VALID_GROQ_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GROQ_API_KEY: VALID_GROQ_A,
      GROQ_API_KEY_1: VALID_GROQ_B,
    });
    const fakePool = makeFakeKeyPool({ enabled: true });

    new GroqProvider(cs, fakePool, poolCfg);

    expect(constructedClients).toHaveLength(2);
    const apiKeys = constructedClients.map(c => c.apiKey).sort();
    expect(apiKeys).toEqual([VALID_GROQ_A, VALID_GROQ_B].sort());
  });

  it('routes chat() through withKey with a flat 24 RPM cap (no daily cap)', async () => {
    const cs = makeConfig({ GROQ_API_KEY: VALID_GROQ_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GROQ_API_KEY: VALID_GROQ_A,
      GROQ_API_KEY_1: VALID_GROQ_B,
    });
    const keys = poolCfg.providers.get('groq')!.keys;
    const withKey = jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
      fn({
        provider: 'groq',
        keyId: keys[0]!.id,
        slot: 0,
        value: keys[0]!.value,
        isProbe: false,
        leasedAt: Date.now(),
        source: 'redis',
      })
    );
    const fakePool = makeFakeKeyPool({ enabled: true, withKeyImpl: withKey });
    const provider = new GroqProvider(cs, fakePool, poolCfg);

    await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
      model: 'llama-3.1-8b-instant',
    });

    expect(withKey).toHaveBeenCalledTimes(1);
    const [providerArg, , opts] = withKey.mock.calls[0] as unknown as [
      string,
      unknown,
      Record<string, unknown>,
    ];
    expect(providerArg).toBe('groq');
    expect(opts).toEqual({ model: 'llama-3.1-8b-instant', perKeyRpmCap: 24 });
    // No perKeyDailyCap — Groq's RPD is high enough that RPM is the bottleneck.
    expect(opts['perKeyDailyCap']).toBeUndefined();
  });

  it('embed() still rejects unsupported (no pool routing for embeddings)', async () => {
    const cs = makeConfig({ GROQ_API_KEY: VALID_GROQ_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      GROQ_API_KEY: VALID_GROQ_A,
    });
    const fakePool = makeFakeKeyPool({ enabled: true });
    const provider = new GroqProvider(cs, fakePool, poolCfg);

    await expect(provider.embed()).rejects.toThrow(
      /does not support embeddings/
    );
  });
});
