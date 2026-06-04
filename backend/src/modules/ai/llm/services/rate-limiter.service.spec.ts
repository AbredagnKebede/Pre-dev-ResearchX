import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../../../common/redis/redis.service';
import { RateLimiterService } from './rate-limiter.service';
import { LLMRateLimiterTimeoutError } from '../errors/llm.errors';

type RateLimiterInternals = {
  maxWaitTimeMs: number;
  checkIntervalMs: number;
  concurrencyScopeFromKey(key: string): string;
};

class FakeRedisService {
  values = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async increment(key: string): Promise<number> {
    const next = Number(this.values.get(key) ?? 0) + 1;
    this.values.set(key, String(next));
    return next;
  }

  async decrement(key: string): Promise<number> {
    const next = Number(this.values.get(key) ?? 0) - 1;
    this.values.set(key, String(next));
    return next;
  }
}

function makeService(config: Record<string, string> = {}) {
  const redis = new FakeRedisService();
  const metrics = {
    increment: jest.fn(),
    setGauge: jest.fn(),
  };
  const configService = {
    get: jest.fn((key: string) => config[key]),
  };
  const service = new RateLimiterService(
    redis as unknown as RedisService,
    configService as unknown as ConfigService
  );
  service.setMetrics(metrics);

  return {
    redis,
    metrics,
    service,
  };
}

describe('Step 10 — RateLimiterService tenant and provider concurrency', () => {
  it('compiles in a Nest module when no metrics sink is registered', async () => {
    const redis = new FakeRedisService();
    const configService = {
      get: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RateLimiterService,
        { provide: RedisService, useValue: redis },
        { provide: ConfigService, useValue: configService },
      ],
    }).compile();

    expect(moduleRef.get(RateLimiterService)).toBeInstanceOf(
      RateLimiterService
    );
    await moduleRef.close();
  });

  it('uses setter-wired metrics without adding a Nest constructor dependency', async () => {
    const redis = new FakeRedisService();
    const metrics = {
      increment: jest.fn(),
      setGauge: jest.fn(),
    };
    const configService = {
      get: jest.fn(
        (key: string) =>
          ({
            LLM_PROVIDER_CONCURRENCY_GOOGLE: '1',
            LLM_TENANT_CONCURRENCY_FREE: '1',
          })[key]
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RateLimiterService,
        { provide: RedisService, useValue: redis },
        { provide: ConfigService, useValue: configService },
      ],
    }).compile();

    const service = moduleRef.get(RateLimiterService);
    service.setMetrics(metrics);

    const lease = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-a',
      tenantTier: 'free',
    });

    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_concurrency_acquired_total',
      expect.objectContaining({ provider: 'google', tenant_id: 'tenant-a' })
    );

    await lease.release();
    await moduleRef.close();
  });

  it('applies per-tier tenant concurrency without blocking other tenants', async () => {
    const { service, metrics } = makeService({
      LLM_PROVIDER_CONCURRENCY_GOOGLE: '2',
      LLM_TENANT_CONCURRENCY_FREE: '1',
    });

    const tenantA = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-a',
      tenantTier: 'free',
    });
    const tenantB = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-b',
      tenantTier: 'free',
    });

    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_concurrency_acquired_total',
      expect.objectContaining({ provider: 'google', tier: 'free' })
    );

    await tenantB.release();
    await tenantA.release();
  });

  it('waits for the same noisy tenant when its tier cap is full', async () => {
    const { service } = makeService({
      LLM_PROVIDER_CONCURRENCY_GOOGLE: '2',
      LLM_TENANT_CONCURRENCY_FREE: '1',
    });

    const first = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-a',
      tenantTier: 'free',
    });

    let resolved = false;
    const secondPromise = service
      .acquireConcurrency({
        provider: 'google',
        tenantId: 'tenant-a',
        tenantTier: 'free',
      })
      .then(lease => {
        resolved = true;
        return lease;
      });

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(resolved).toBe(false);

    await first.release();
    const second = await secondPromise;
    expect(resolved).toBe(true);
    await second.release();
  });

  it('caps fallback provider concurrency separately from normal provider slots', async () => {
    const { service, metrics } = makeService({
      LLM_PROVIDER_CONCURRENCY_GROQ: '2',
      LLM_FALLBACK_CONCURRENCY_GROQ: '1',
      LLM_TENANT_CONCURRENCY_PREMIUM: '4',
    });

    const first = await service.acquireConcurrency({
      provider: 'groq',
      tenantId: 'tenant-a',
      tenantTier: 'premium',
      fallback: true,
    });

    let resolved = false;
    const secondPromise = service
      .acquireConcurrency({
        provider: 'groq',
        tenantId: 'tenant-b',
        tenantTier: 'premium',
        fallback: true,
      })
      .then(lease => {
        resolved = true;
        return lease;
      });

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(resolved).toBe(false);
    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_concurrency_blocked_total',
      expect.objectContaining({ provider: 'groq', scope: 'fallback' })
    );

    await first.release();
    const second = await secondPromise;
    await second.release();
  });
});

describe('Step 18 — RateLimiterService scale simulations', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lets quiet tenants acquire capacity while one noisy tenant is blocked by its own cap', async () => {
    const { service, metrics } = makeService({
      LLM_PROVIDER_CONCURRENCY_GOOGLE: '2',
      LLM_TENANT_CONCURRENCY_FREE: '1',
    });

    const noisyFirst = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-noisy',
      tenantTier: 'free',
    });

    let noisySecondResolved = false;
    const noisySecondPromise = service
      .acquireConcurrency({
        provider: 'google',
        tenantId: 'tenant-noisy',
        tenantTier: 'free',
      })
      .then(lease => {
        noisySecondResolved = true;
        return lease;
      });

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(noisySecondResolved).toBe(false);

    const quietTenant = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-quiet',
      tenantTier: 'free',
    });

    expect(noisySecondResolved).toBe(false);
    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_concurrency_blocked_total',
      expect.objectContaining({
        provider: 'google',
        tenant_id: 'tenant-noisy',
        scope: 'tenant',
      })
    );

    await quietTenant.release();
    await noisyFirst.release();
    const noisySecond = await noisySecondPromise;
    expect(noisySecondResolved).toBe(true);
    await noisySecond.release();
  });

  it('applies tier-specific tenant caps under shared provider capacity', async () => {
    const { service } = makeService({
      LLM_PROVIDER_CONCURRENCY_GOOGLE: '6',
      LLM_TENANT_CONCURRENCY_FREE: '1',
      LLM_TENANT_CONCURRENCY_PREMIUM: '3',
    });

    const freeFirst = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-free',
      tenantTier: 'free',
    });
    let freeSecondResolved = false;
    const freeSecondPromise = service
      .acquireConcurrency({
        provider: 'google',
        tenantId: 'tenant-free',
        tenantTier: 'free',
      })
      .then(lease => {
        freeSecondResolved = true;
        return lease;
      });

    const premiumLeases = await Promise.all(
      [1, 2, 3].map(index =>
        service
          .acquireConcurrency({
            provider: 'google',
            tenantId: 'tenant-premium',
            tenantTier: 'premium',
          })
          .then(lease => ({ index, lease }))
      )
    );

    expect(premiumLeases).toHaveLength(3);
    expect(freeSecondResolved).toBe(false);

    await Promise.all(premiumLeases.map(({ lease }) => lease.release()));
    await freeFirst.release();
    const freeSecond = await freeSecondPromise;
    await freeSecond.release();
  });

  it('tracks provider RPM usage and remaining capacity with manual safety limits', async () => {
    const { service } = makeService({
      GEMINI_RPM_LIMIT: '10',
    });

    await service.acquire('google');

    expect(await service.getCurrentCount('google')).toBe(1);
    expect(await service.getRemainingRequests('google')).toBe(7);
  });

  it('uses configured provider defaults when manual RPM overrides are invalid', async () => {
    const { service } = makeService({
      GROQ_RPM_LIMIT: '0',
      OPENROUTER_RPM_LIMIT: '-1',
    });

    await service.acquire('groq');
    await service.acquire('openrouter');

    expect(await service.getCurrentCount('groq')).toBe(1);
    expect(await service.getRemainingRequests('groq')).toBe(23);
    expect(await service.getCurrentCount('openrouter')).toBe(1);
    expect(await service.getRemainingRequests('openrouter')).toBe(15);
  });

  it('uses positive manual RPM overrides for fallback providers', async () => {
    const { service } = makeService({
      GROQ_RPM_LIMIT: '50',
      OPENROUTER_RPM_LIMIT: '25',
    });

    await service.acquire('groq');
    await service.acquire('openrouter');

    expect(await service.getRemainingRequests('groq')).toBe(39);
    expect(await service.getRemainingRequests('openrouter')).toBe(19);
  });

  it('falls back to detected Google tier limits when the manual Google RPM is invalid', async () => {
    const { service } = makeService({
      GEMINI_RPM_LIMIT: '-1',
      GEMINI_TIER: 'tier1',
    });

    await service.acquire('google');

    expect(await service.getRemainingRequests('google')).toBe(239);
  });

  it('records provider cooldowns and ignores expired cooldowns before acquiring capacity', async () => {
    const { service, redis } = makeService();

    await service.recordRateLimitError('google', 30);
    expect(redis.values.get('llm:cooldown:google')).toBeDefined();

    redis.values.set(
      'llm:cooldown:google',
      String(Math.floor(Date.now() / 1000) - 1)
    );
    await service.acquire('google');

    expect(await service.getCurrentCount('google')).toBe(1);
  });

  it('falls back to the default RPM policy for unknown providers', async () => {
    const { service } = makeService();

    await service.acquire('anthropic');

    expect(await service.getCurrentCount('anthropic')).toBe(1);
    expect(await service.getRemainingRequests('anthropic')).toBe(7);
  });

  it('allows approaching the safety margin without blocking the request', async () => {
    const { service } = makeService({
      GEMINI_RPM_LIMIT: '2',
    });

    await service.acquire('google');

    expect(await service.getCurrentCount('google')).toBe(1);
    expect(await service.getRemainingRequests('google')).toBe(0);
  });

  it('keeps a positive safety margin for very low manual RPM limits', async () => {
    const { service } = makeService({
      GEMINI_RPM_LIMIT: '1',
    });

    await service.acquire('google');

    expect(await service.getCurrentCount('google')).toBe(1);
    expect(await service.getRemainingRequests('google')).toBe(0);
  });

  it('times out instead of spinning forever when RPM capacity stays exhausted', async () => {
    const { service } = makeService({
      GEMINI_RPM_LIMIT: '1',
    });
    jest.spyOn(Math, 'random').mockReturnValue(0);
    (service as unknown as RateLimiterInternals).maxWaitTimeMs = 5;
    (service as unknown as RateLimiterInternals).checkIntervalMs = 1;

    await service.acquire('google');

    await expect(service.acquire('google')).rejects.toBeInstanceOf(
      LLMRateLimiterTimeoutError
    );
  });

  it('times out instead of starving unrelated work when provider concurrency is saturated', async () => {
    const { service, metrics } = makeService({
      LLM_PROVIDER_CONCURRENCY_GOOGLE: '1',
      LLM_TENANT_CONCURRENCY_FREE: '2',
    });
    (service as unknown as RateLimiterInternals).maxWaitTimeMs = 5;
    (service as unknown as RateLimiterInternals).checkIntervalMs = 1;
    const first = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-a',
      tenantTier: 'free',
    });

    await expect(
      service.acquireConcurrency({
        provider: 'google',
        tenantId: 'tenant-b',
        tenantTier: 'free',
      })
    ).rejects.toBeInstanceOf(LLMRateLimiterTimeoutError);

    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_concurrency_timeout_total',
      expect.objectContaining({
        provider: 'google',
        tenant_id: 'tenant-b',
      })
    );

    await first.release();
  });

  it('uses default tenant-tier concurrency limits when no overrides are configured', async () => {
    const { service } = makeService({
      LLM_PROVIDER_CONCURRENCY_GOOGLE: '12',
    });

    const basic = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-basic',
      tenantTier: 'basic',
    });
    const enterprise = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-enterprise',
      tenantTier: 'enterprise',
    });
    const invalidTier = await service.acquireConcurrency({
      provider: 'google',
      tenantId: 'tenant-unknown',
      tenantTier: 'unknown-tier',
    });

    expect(
      (service as unknown as RateLimiterInternals).concurrencyScopeFromKey(
        'not-a-known-concurrency-key'
      )
    ).toBe('unknown');

    await invalidTier.release();
    await enterprise.release();
    await basic.release();
  });
});
