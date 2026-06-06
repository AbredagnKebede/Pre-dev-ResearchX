/**
 * Unit tests for `KeyPoolAdminController`. The controller is a thin shell
 * over `LLMKeyPoolService`; these tests pin the contract that:
 *   - The 3-provider aggregate view fans out to every known provider.
 *   - Unknown providers in the URL produce a 400, not a 500.
 *   - Restore returns the service's `KeyRestoreResult` verbatim.
 *   - Service-level "key not found" throws map to 404.
 */

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { KeyPoolAdminController } from './key-pool-admin.controller';
import type { LLMKeyPoolService } from '../ai/llm/keypool/key-pool.service';
import type { LLMProviderName } from '../ai/llm/types/llm.types';
import type {
  KeyDetail,
  KeyPoolSnapshot,
  KeyRestoreResult,
} from '../ai/llm/keypool/key-pool.types';

type AdminProvider = 'google' | 'groq' | 'openrouter';

function makeSnapshot(provider: AdminProvider): KeyPoolSnapshot {
  return {
    provider,
    total: 3,
    available: 2,
    cooling: 1,
    long_cool: 0,
    revoked: 0,
  };
}

function makeDetail(keyId: string, state: KeyDetail['state']): KeyDetail {
  return {
    keyId,
    state,
    effectiveState: state,
    cooldownRemainingSec: state === 'cooling' ? 30 : 0,
    inflight: 0,
    failures: 0,
    probeAttempts: 0,
    consecutive429: 0,
  };
}

function makeFakeService(
  overrides: Partial<{
    enabled: boolean;
    snapshot: (p: string) => KeyPoolSnapshot;
    details: (p: string) => KeyDetail[];
    configured: (p: string) => Array<{ keyId: string; slot: number }>;
    restore: (p: string, k: string) => Promise<KeyRestoreResult>;
  }> = {}
): LLMKeyPoolService {
  return {
    isEnabled: () => overrides.enabled ?? true,
    getSnapshot: jest.fn(async (p: string) =>
      (overrides.snapshot ?? makeSnapshot)(p as AdminProvider)
    ),
    getKeyDetails: jest.fn(async (p: string) =>
      (overrides.details ?? (() => [makeDetail('abc12345', 'available')]))(p)
    ),
    listConfiguredKeys: jest.fn((p: string) =>
      (overrides.configured ?? (() => [{ keyId: 'abc12345', slot: 0 }]))(p)
    ),
    restoreKey: jest.fn(async (p: string, k: string) => {
      if (overrides.restore) return overrides.restore(p, k);
      return {
        provider: p as LLMProviderName,
        keyId: k,
        previousState: 'revoked',
        restoredAt: Date.now(),
      };
    }),
  } as unknown as LLMKeyPoolService;
}

describe('KeyPoolAdminController.listAll', () => {
  it('fans out to every provider and returns the poolEnabled flag', async () => {
    const svc = makeFakeService();
    const controller = new KeyPoolAdminController(svc);

    const result = await controller.listAll();

    expect(result.poolEnabled).toBe(true);
    expect(result.providers).toHaveLength(3);
    expect(result.providers.map(p => p.provider).sort()).toEqual([
      'google',
      'groq',
      'openrouter',
    ]);
    expect(svc.getSnapshot).toHaveBeenCalledTimes(3);
    expect(svc.getKeyDetails).toHaveBeenCalledTimes(3);
  });

  it('reports poolEnabled=false when the service has no keys', async () => {
    const svc = makeFakeService({ enabled: false });
    const controller = new KeyPoolAdminController(svc);

    const result = await controller.listAll();
    expect(result.poolEnabled).toBe(false);
  });
});

describe('KeyPoolAdminController.listOne', () => {
  it('returns the per-provider view for a known provider', async () => {
    const svc = makeFakeService();
    const controller = new KeyPoolAdminController(svc);

    const result = await controller.listOne('google');

    expect(result.provider).toBe('google');
    expect(result.snapshot.total).toBe(3);
    expect(result.keys).toHaveLength(1);
    expect(result.configured).toHaveLength(1);
  });

  it('throws BadRequestException for unknown providers', async () => {
    const svc = makeFakeService();
    const controller = new KeyPoolAdminController(svc);

    await expect(controller.listOne('cohere')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });
});

describe('KeyPoolAdminController.restore', () => {
  it('delegates to keyPool.restoreKey and returns the result', async () => {
    const svc = makeFakeService();
    const controller = new KeyPoolAdminController(svc);

    const result = await controller.restore('google', 'abc12345');

    expect(svc.restoreKey).toHaveBeenCalledWith('google', 'abc12345');
    expect(result.provider).toBe('google');
    expect(result.previousState).toBe('revoked');
  });

  it('translates service "not found" errors into 404', async () => {
    const svc = makeFakeService({
      restore: async () => {
        throw new Error(
          'KeyPool: key_id ghost00 not found for provider google'
        );
      },
    });
    const controller = new KeyPoolAdminController(svc);

    await expect(
      controller.restore('google', 'ghost00')
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects unknown providers before reaching the service', async () => {
    const svc = makeFakeService();
    const controller = new KeyPoolAdminController(svc);

    await expect(
      controller.restore('cohere', 'abc12345')
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(svc.restoreKey).not.toHaveBeenCalled();
  });

  it('propagates non-"not found" errors as-is (do not silently 404 on Redis errors)', async () => {
    const svc = makeFakeService({
      restore: async () => {
        throw new Error('redis-down');
      },
    });
    const controller = new KeyPoolAdminController(svc);

    await expect(controller.restore('google', 'abc12345')).rejects.toThrow(
      'redis-down'
    );
  });

  it('maps a non-Error "not found" rejection to 404 via String coercion', async () => {
    const svc = makeFakeService({
      restore: async () => {
        // eslint-disable-next-line @typescript-eslint/no-throw-literal
        throw 'key_id ghost not found';
      },
    });
    const controller = new KeyPoolAdminController(svc);

    await expect(controller.restore('google', 'ghost')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });
});
