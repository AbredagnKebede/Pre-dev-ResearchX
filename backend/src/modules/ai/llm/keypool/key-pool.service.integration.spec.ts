/**
 * Integration tests for the LLMKeyPoolService Lua scripts against a real Redis.
 *
 * Skipped unless `REDIS_URL` is set, mirroring the pattern in
 * `files.localstack.integration.spec.ts`. These tests prove the cross-process
 * Lua-script contracts that the unit-spec's mocked `redis.eval` cannot:
 *   - lazy cooldown expiry transitions `cooling → available` on next lease
 *   - 3 consecutive 429s escalate `cooling → long_cool`
 *   - per-key-per-model RPM cap rejects beyond N leases in one window
 *   - per-key daily cap rejects beyond N leases in one day
 *   - inflight counter increments on lease and decrements on report
 *   - auth_failed sets `revoked` and the key is never leased again
 *
 * Run locally with: `REDIS_URL=redis://localhost:6379 npx jest key-pool.service.integration`
 */

import { Redis } from 'ioredis';
import { KeyPoolConfigLoader } from './key-pool.config';
import { LLMKeyPoolService } from './key-pool.service';

const REDIS_URL = process.env.REDIS_URL;
const describeIntegration = REDIS_URL ? describe : describe.skip;

const VALID_GEMINI_A = 'AIzaSyAaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPp00';
const VALID_GEMINI_B = 'AIzaSyDDifferentDifferentDifferentDifff1';
const VALID_GEMINI_C = 'AIzaSyEEthirdThirdThirdThirdThirdThird0000';

describeIntegration('LLMKeyPoolService (Redis integration)', () => {
  jest.setTimeout(20_000);

  let redis: Redis;
  let svc: LLMKeyPoolService;
  let keyIds: string[];

  beforeAll(async () => {
    redis = new Redis(REDIS_URL!);
  });

  afterAll(async () => {
    await redis.quit();
  });

  beforeEach(async () => {
    const cursor = await redis.scan(
      0,
      'MATCH',
      'llm:keypool:google:*',
      'COUNT',
      1000
    );
    if (cursor[1].length > 0) await redis.del(...cursor[1]);

    const config = KeyPoolConfigLoader.load({
      LLM_KEY_POOL_ENABLED: 'true',
      GEMINI_API_KEY: VALID_GEMINI_A,
      GEMINI_API_KEY_1: VALID_GEMINI_B,
      GEMINI_API_KEY_2: VALID_GEMINI_C,
    } as NodeJS.ProcessEnv);
    keyIds = config.providers.get('google')!.keys.map(k => k.id);
    svc = new LLMKeyPoolService({ redis, config });
  });

  it('rotates across keys when leased back-to-back (least-loaded + RR tie-break)', async () => {
    const leases = await Promise.all(
      Array.from({ length: 6 }).map(() =>
        svc.leaseKey('google', { model: 'gemini-1.5-flash', perKeyRpmCap: 100 })
      )
    );

    const used = leases.map(l => l!.keyId);
    // With inflight as the primary sort key and 3 keys, expect each key to appear
    // exactly twice across 6 calls (inflight={0,0,0} → {1,0,0} → {1,1,0} → ... → {2,2,2}).
    const counts = keyIds.map(id => used.filter(u => u === id).length);
    expect(counts).toEqual([2, 2, 2]);
  });

  it('enforces per-key per-model RPM cap (rejects beyond cap in same window)', async () => {
    const PER_KEY_CAP = 2;
    const leases = await Promise.all(
      Array.from({ length: 3 * PER_KEY_CAP + 2 }).map(() =>
        svc.leaseKey('google', {
          model: 'gemini-1.5-flash',
          perKeyRpmCap: PER_KEY_CAP,
        })
      )
    );

    const granted = leases.filter(l => l !== null);
    const exhausted = leases.filter(l => l === null);

    expect(granted).toHaveLength(3 * PER_KEY_CAP); // 6 — every key hit its cap
    expect(exhausted).toHaveLength(2);
  });

  it('lazy-expires cooling state on next lease when cooldown_at has passed', async () => {
    // Manually plant a "cooling but expired" state on key 0
    const k0 = `llm:keypool:google:${keyIds[0]}`;
    await redis.set(`${k0}:state`, 'cooling');
    await redis.set(`${k0}:cooldown_at`, String(Date.now() - 1000));

    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 100,
    });
    expect(lease).not.toBeNull();

    const stateAfter = await redis.get(`${k0}:state`);
    const cooldownAfter = await redis.get(`${k0}:cooldown_at`);
    expect(stateAfter).toBe('available');
    expect(cooldownAfter).toBeNull();
  });

  it('escalates cooling → long_cool after 3 consecutive 429s without intervening success', async () => {
    const lease1 = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 100,
    });
    await svc.reportOutcome(lease1!, {
      kind: 'rate_limited',
      retryAfterSec: 1,
    });
    const state1 = await redis.get(`llm:keypool:google:${lease1!.keyId}:state`);
    expect(state1).toBe('cooling');

    // Manually expire the cooldown to allow the same key to be re-leased
    await redis.del(`llm:keypool:google:${lease1!.keyId}:cooldown_at`);
    await redis.set(`llm:keypool:google:${lease1!.keyId}:state`, 'available');

    const lease2 = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 100,
      excludeKeyIds: keyIds.filter(id => id !== lease1!.keyId),
    });
    await svc.reportOutcome(lease2!, {
      kind: 'rate_limited',
      retryAfterSec: 1,
    });

    await redis.del(`llm:keypool:google:${lease1!.keyId}:cooldown_at`);
    await redis.set(`llm:keypool:google:${lease1!.keyId}:state`, 'available');

    const lease3 = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 100,
      excludeKeyIds: keyIds.filter(id => id !== lease1!.keyId),
    });
    await svc.reportOutcome(lease3!, {
      kind: 'rate_limited',
      retryAfterSec: 1,
    });

    const finalState = await redis.get(
      `llm:keypool:google:${lease1!.keyId}:state`
    );
    expect(finalState).toBe('long_cool');
  });

  it('auth_failed sets revoked and the key is never leased again in this test', async () => {
    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 100,
    });
    await svc.reportOutcome(lease!, { kind: 'auth_failed' });

    const state = await redis.get(`llm:keypool:google:${lease!.keyId}:state`);
    expect(state).toBe('revoked');

    // Subsequent leases should never return the revoked key
    const followups = await Promise.all(
      Array.from({ length: 20 }).map(() =>
        svc.leaseKey('google', { model: 'gemini-1.5-flash', perKeyRpmCap: 100 })
      )
    );
    expect(followups.every(l => l!.keyId !== lease!.keyId)).toBe(true);
  });

  it('inflight counter increments on lease and decrements on report', async () => {
    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 100,
    });
    const inflightAfterLease = await redis.get(
      `llm:keypool:google:${lease!.keyId}:inflight`
    );
    expect(inflightAfterLease).toBe('1');

    await svc.reportOutcome(lease!, { kind: 'success' });
    const inflightAfterReport = await redis.get(
      `llm:keypool:google:${lease!.keyId}:inflight`
    );
    expect(inflightAfterReport).toBe('0');
  });

  it('success outcome clears failures, consecutive_429, and probe_attempts counters', async () => {
    const lease = await svc.leaseKey('google', {
      model: 'gemini-1.5-flash',
      perKeyRpmCap: 100,
    });
    const prefix = `llm:keypool:google:${lease!.keyId}`;

    await redis.set(`${prefix}:failures`, '2');
    await redis.set(`${prefix}:consecutive_429`, '2');
    await redis.set(`${prefix}:probe_attempts`, '1');

    await svc.reportOutcome(lease!, { kind: 'success' });

    expect(await redis.get(`${prefix}:failures`)).toBeNull();
    expect(await redis.get(`${prefix}:consecutive_429`)).toBeNull();
    expect(await redis.get(`${prefix}:probe_attempts`)).toBeNull();
  });

  it('enforces per-key daily cap when configured', async () => {
    const PER_KEY_DAILY = 2;
    const leases = await Promise.all(
      Array.from({ length: 3 * PER_KEY_DAILY + 2 }).map(() =>
        svc.leaseKey('google', {
          model: 'gemini-1.5-flash',
          perKeyRpmCap: 100,
          perKeyDailyCap: PER_KEY_DAILY,
        })
      )
    );

    const granted = leases.filter(l => l !== null);
    expect(granted).toHaveLength(3 * PER_KEY_DAILY);
  });
});
