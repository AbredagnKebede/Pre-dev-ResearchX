import {
  computeDynamicThresholdMs,
  DEFAULT_BOUNDS,
  DynamicThresholdsService,
  p95,
  type PhaseThresholdBounds,
} from './dynamic-thresholds';

/**
 * Step 14 — Dynamic Threshold tests.
 *
 * Two layers covered:
 *   1. Pure helpers (`p95`, `computeDynamicThresholdMs`) — these are the
 *      math the rest of the system trusts. Edge cases are pinned here.
 *   2. `DynamicThresholdsService` — verifies cache fallback semantics,
 *      Redis read/write, and Postgres sample shape.
 */

const BOUNDS: PhaseThresholdBounds = {
  minMs: 1_000,
  maxMs: 100_000,
  multiplier: 2.0,
};

describe('p95', () => {
  it('returns 0 for empty input', () => {
    expect(p95([])).toBe(0);
  });

  it('returns the only sample when length is 1', () => {
    expect(p95([42])).toBe(42);
  });

  it('returns the largest value for tiny arrays', () => {
    // length 2 → rank = 0.95 * 1 = 0.95 → between sorted[0] and sorted[1]
    expect(p95([1, 100])).toBeCloseTo(95.05, 2);
  });

  it('handles a uniform distribution close to the 95th percentile', () => {
    const samples = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    // rank = 0.95 * 99 = 94.05 → interp between sorted[94] (95) and sorted[95] (96)
    const result = p95(samples);
    expect(result).toBeCloseTo(95.05, 2);
  });

  it('is order-independent', () => {
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const shuffled = [10, 1, 5, 7, 3, 9, 2, 8, 4, 6];
    expect(p95(sorted)).toBe(p95(shuffled));
  });
});

describe('computeDynamicThresholdMs', () => {
  it('returns bounds.maxMs when the sample size is below the floor', () => {
    expect(computeDynamicThresholdMs([100, 200, 300], BOUNDS, 10)).toBe(
      BOUNDS.maxMs,
    );
  });

  it('clamps below bounds.minMs', () => {
    // Tiny samples → p95×2 < minMs → return minMs
    const samples = Array.from({ length: 20 }, () => 100); // 100ms each
    expect(computeDynamicThresholdMs(samples, BOUNDS, 10)).toBe(BOUNDS.minMs);
  });

  it('clamps above bounds.maxMs', () => {
    const samples = Array.from({ length: 20 }, () => 200_000); // 200s each
    expect(computeDynamicThresholdMs(samples, BOUNDS, 10)).toBe(BOUNDS.maxMs);
  });

  it('returns p95×multiplier inside the bounds', () => {
    // 20 samples, mostly small + one tail. p95 will be near the tail.
    const samples = [
      ...Array.from({ length: 19 }, () => 10_000),
      30_000,
    ];
    const result = computeDynamicThresholdMs(samples, BOUNDS, 10);
    expect(result).toBeGreaterThanOrEqual(BOUNDS.minMs);
    expect(result).toBeLessThanOrEqual(BOUNDS.maxMs);
    // Should be roughly p95 * 2 — and we know p95 ~30_000.
    expect(result).toBeGreaterThan(20_000);
    expect(result).toBeLessThan(80_000);
  });
});

describe('DynamicThresholdsService', () => {
  function makeService(overrides: any = {}) {
    const store = new Map<string, string>();
    const getMock = jest.fn(async (key: string) => store.get(key) ?? null);
    const setMock = jest.fn(async (key: string, value: string, ..._rest: any[]) => {
      store.set(key, value);
    });
    const redis = { get: getMock, set: setMock, store };

    const prisma = {
      researchTask: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      reportVersion: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const service = new DynamicThresholdsService({
      prisma: prisma as any,
      redis: redis as any,
      bounds: DEFAULT_BOUNDS,
      now: () => 1_700_000_000_000,
      ...overrides,
    });

    return { service, prisma, redis };
  }

  it('getThresholdMs returns bounds.maxMs on cache miss (conservative default)', async () => {
    const { service } = makeService();
    const value = await service.getThresholdMs('processing');
    expect(value).toBe(DEFAULT_BOUNDS.processing.maxMs);
  });

  it('getThresholdMs returns the cached integer when present', async () => {
    const { service, redis } = makeService();
    redis.store.set('dyn-threshold:processing', '12345');
    const value = await service.getThresholdMs('processing');
    expect(value).toBe(12345);
  });

  it('getThresholdMs ignores non-numeric or non-positive cache entries', async () => {
    const { service, redis } = makeService();
    redis.store.set('dyn-threshold:rendering', 'NaN');
    expect(await service.getThresholdMs('rendering')).toBe(
      DEFAULT_BOUNDS.rendering.maxMs,
    );
    redis.store.set('dyn-threshold:rendering', '-5');
    expect(await service.getThresholdMs('rendering')).toBe(
      DEFAULT_BOUNDS.rendering.maxMs,
    );
  });

  it('recomputeAll partitions task samples by refinement scope and clamps to bounds', async () => {
    const { service, prisma } = makeService();
    // Use values that, after ×2 multiplier, land safely within
    // [DEFAULT_BOUNDS.processing.minMs (10 min), maxMs (120 min)].
    // 20-min samples × 2 = 40 min (in-bounds for processing).
    // 30-min samples × 2 = 60 min (in-bounds for refining).
    const PROCESSING_SAMPLE_MS = 20 * 60_000;
    const REFINING_SAMPLE_MS = 30 * 60_000;
    prisma.researchTask.findMany.mockImplementation(async (args: any) => {
      if (args.where.refinementVersionId === null) {
        return Array.from({ length: 30 }, () => ({
          executionTimeMs: PROCESSING_SAMPLE_MS,
        }));
      }
      return Array.from({ length: 30 }, () => ({
        executionTimeMs: REFINING_SAMPLE_MS,
      }));
    });

    const result = await service.recomputeAll();
    expect(result.processing).toBe(PROCESSING_SAMPLE_MS * 2);
    expect(result.refining).toBe(REFINING_SAMPLE_MS * 2);
  });

  it('recomputeAll clamps to bounds.minMs when samples are unrealistically small', async () => {
    const { service, prisma } = makeService();
    prisma.researchTask.findMany.mockResolvedValue(
      // 30s × 2 = 60s, well below the 10-min minMs floor.
      Array.from({ length: 30 }, () => ({ executionTimeMs: 30_000 })),
    );

    const result = await service.recomputeAll();
    expect(result.processing).toBe(DEFAULT_BOUNDS.processing.minMs);
  });

  it('recomputeAll persists each phase to Redis with the dynamic value', async () => {
    const { service, prisma, redis } = makeService();
    const SAMPLE_MS = 20 * 60_000;
    prisma.researchTask.findMany.mockResolvedValue(
      Array.from({ length: 30 }, () => ({ executionTimeMs: SAMPLE_MS })),
    );

    await service.recomputeAll();

    expect(redis.set).toHaveBeenCalledWith(
      'dyn-threshold:processing',
      expect.any(String),
      'EX',
      expect.any(Number),
    );
    const cached = await service.getThresholdMs('processing');
    expect(cached).toBe(SAMPLE_MS * 2);
  });

  it('recomputeAll returns bounds.maxMs for phases with no samples (insufficient data)', async () => {
    const { service } = makeService();
    const result = await service.recomputeAll();
    expect(result.processing).toBe(DEFAULT_BOUNDS.processing.maxMs);
    expect(result.synthesizing).toBe(DEFAULT_BOUNDS.synthesizing.maxMs);
  });
});
