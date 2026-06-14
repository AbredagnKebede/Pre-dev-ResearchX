/**
 * Pool-routing tests for `OpenRouterProvider`. Mirror of the Groq spec but
 * also exercises the daily-cap path (OpenRouter's free tier has a 50 RPD per
 * key cap that is the operational bottleneck).
 */

import { ConfigService } from '@nestjs/config';
import {
  KeyPoolConfigLoader,
  type KeyPoolConfig,
} from '../keypool/key-pool.config';
import { LLMKeyPoolService } from '../keypool/key-pool.service';
import type { KeyLease } from '../keypool/key-pool.types';

type WithKeyCall = [string, (l: KeyLease) => unknown, Record<string, unknown>];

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
                { message: { content: 'pong' }, finish_reason: 'stop' },
              ],
              model: 'meta-llama/llama-3.2-3b-instruct:free',
              usage: {
                prompt_tokens: 2,
                completion_tokens: 1,
                total_tokens: 3,
              },
            })),
          },
        },
        embeddings: {
          create: jest.fn(async () => ({
            data: [{ embedding: [0.1, 0.2, 0.3] }],
            model: 'openai/text-embedding-3-small',
            usage: { total_tokens: 3 },
          })),
        },
      };
    });
});

import { OpenRouterProvider } from './openrouter.provider';

const VALID_OR_A = 'sk-or-v1-AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPp00';
const VALID_OR_B = 'sk-or-v1-DifferentDifferentDifferentDifferent';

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

describe('OpenRouterProvider — legacy path (pool OFF)', () => {
  it('builds exactly one legacy client when no pool is configured', () => {
    const cs = makeConfig({ OPENROUTER_API_KEY: VALID_OR_A });
    new OpenRouterProvider(cs);

    expect(constructedClients).toHaveLength(1);
    expect(constructedClients[0]!.apiKey).toBe(VALID_OR_A);
    expect(constructedClients[0]!.baseURL).toBe('https://openrouter.ai/api/v1');
  });
});

describe('OpenRouterProvider — pool path (pool ON)', () => {
  it('builds one OpenAI client per KeyDescriptor', () => {
    const cs = makeConfig({ OPENROUTER_API_KEY: VALID_OR_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      OPENROUTER_API_KEY: VALID_OR_A,
      OPENROUTER_API_KEY_1: VALID_OR_B,
    });
    const fakePool = makeFakeKeyPool({ enabled: true });

    new OpenRouterProvider(cs, fakePool, poolCfg);

    expect(constructedClients).toHaveLength(2);
  });

  it('applies the 16 RPM / 40 RPD cap on free models', async () => {
    const cs = makeConfig({ OPENROUTER_API_KEY: VALID_OR_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      OPENROUTER_API_KEY: VALID_OR_A,
      OPENROUTER_API_KEY_1: VALID_OR_B,
    });
    const keys = poolCfg.providers.get('openrouter')!.keys;
    const withKey = jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
      fn({
        provider: 'openrouter',
        keyId: keys[0]!.id,
        slot: 0,
        value: keys[0]!.value,
        isProbe: false,
        leasedAt: Date.now(),
        source: 'redis',
      })
    );
    const fakePool = makeFakeKeyPool({ enabled: true, withKeyImpl: withKey });
    const provider = new OpenRouterProvider(cs, fakePool, poolCfg);

    await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
      model: 'meta-llama/llama-3.2-3b-instruct:free',
    });

    expect((withKey.mock.calls as unknown as WithKeyCall[])[0]![2]).toEqual({
      model: 'meta-llama/llama-3.2-3b-instruct:free',
      perKeyRpmCap: 16,
      perKeyDailyCap: 40,
    });
  });

  it('applies no daily cap on non-free models', async () => {
    const cs = makeConfig({ OPENROUTER_API_KEY: VALID_OR_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      OPENROUTER_API_KEY: VALID_OR_A,
    });
    const keys = poolCfg.providers.get('openrouter')!.keys;
    const withKey = jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
      fn({
        provider: 'openrouter',
        keyId: keys[0]!.id,
        slot: 0,
        value: keys[0]!.value,
        isProbe: false,
        leasedAt: Date.now(),
        source: 'redis',
      })
    );
    const fakePool = makeFakeKeyPool({ enabled: true, withKeyImpl: withKey });
    const provider = new OpenRouterProvider(cs, fakePool, poolCfg);

    await provider.chat({
      messages: [{ role: 'user', content: 'ping' }],
      model: 'anthropic/claude-3-haiku',
    });

    expect((withKey.mock.calls as unknown as WithKeyCall[])[0]![2]).toEqual({
      model: 'anthropic/claude-3-haiku',
      perKeyRpmCap: 200,
      perKeyDailyCap: undefined,
    });
  });

  it('routes embed() through withKey', async () => {
    const cs = makeConfig({ OPENROUTER_API_KEY: VALID_OR_A });
    const poolCfg = makePoolConfig({
      LLM_KEY_POOL_ENABLED: 'true',
      OPENROUTER_API_KEY: VALID_OR_A,
    });
    const keys = poolCfg.providers.get('openrouter')!.keys;
    const withKey = jest.fn(async (_p: unknown, fn: (l: KeyLease) => unknown) =>
      fn({
        provider: 'openrouter',
        keyId: keys[0]!.id,
        slot: 0,
        value: keys[0]!.value,
        isProbe: false,
        leasedAt: Date.now(),
        source: 'redis',
      })
    );
    const fakePool = makeFakeKeyPool({ enabled: true, withKeyImpl: withKey });
    const provider = new OpenRouterProvider(cs, fakePool, poolCfg);

    await provider.embed({ input: 'embed this' });

    expect(withKey).toHaveBeenCalledTimes(1);
    expect((withKey.mock.calls as unknown as WithKeyCall[])[0]![0]).toBe(
      'openrouter'
    );
  });
});
