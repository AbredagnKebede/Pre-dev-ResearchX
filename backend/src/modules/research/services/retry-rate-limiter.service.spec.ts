import { RetryRateLimiter } from './retry-rate-limiter.service';
import type { RedisService } from '../../../common/redis/redis.service';

/**
 * Step 12 — RetryRateLimiter unit tests.
 *
 * We drive the limiter with an in-memory fake of the RedisService surface
 * we actually use (`get`, `set`, `increment`, `del`, `ttl`). This keeps
 * tests hermetic and fast while still exercising the per-task lock /
 * per-project counter interaction that production code relies on.
 */

interface StoreEntry {
  value: string;
  expiresAt: number | null; // epoch ms
}

class FakeRedis {
  private store = new Map<string, StoreEntry>();
  private now = 1_000_000;

  // Test seam — let the spec advance "wall clock" deterministically.
  advance(ms: number): void {
    this.now += ms;
  }

  private isExpired(entry: StoreEntry): boolean {
    return entry.expiresAt !== null && entry.expiresAt <= this.now;
  }

  private read(key: string): StoreEntry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (this.isExpired(entry)) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  async get(key: string): Promise<string | null> {
    return this.read(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.store.set(key, {
      value,
      expiresAt: ttlSeconds ? this.now + ttlSeconds * 1000 : null,
    });
  }

  async increment(key: string, ttlSeconds?: number): Promise<number> {
    const existing = this.read(key);
    if (!existing) {
      this.store.set(key, {
        value: '1',
        expiresAt: ttlSeconds ? this.now + ttlSeconds * 1000 : null,
      });
      return 1;
    }
    const next = parseInt(existing.value, 10) + 1;
    existing.value = String(next);
    return next;
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async ttl(key: string): Promise<number> {
    const entry = this.read(key);
    if (!entry) return -2;
    if (entry.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((entry.expiresAt - this.now) / 1000));
  }
}

describe('RetryRateLimiter', () => {
  let redis: FakeRedis;
  let limiter: RetryRateLimiter;

  beforeEach(() => {
    redis = new FakeRedis();
    limiter = new RetryRateLimiter(redis as unknown as RedisService);
  });

  it('allows the first retry for a project/task pair', async () => {
    const result = await limiter.tryAcquire('p1', 't1');
    expect(result.allowed).toBe(true);
    expect(result.reason).toBeUndefined();
  });

  it('rejects a back-to-back retry with per_task_cooldown reason', async () => {
    await limiter.tryAcquire('p1', 't1');
    const second = await limiter.tryAcquire('p1', 't1');
    expect(second.allowed).toBe(false);
    expect(second.reason).toBe('per_task_cooldown');
    expect(second.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('allows retry on a different task within the same project', async () => {
    await limiter.tryAcquire('p1', 't1');
    const other = await limiter.tryAcquire('p1', 't2');
    expect(other.allowed).toBe(true);
  });

  it('enforces the per-project sliding window limit', async () => {
    // Default is 10 — burn through them across distinct tasks.
    for (let i = 0; i < 10; i++) {
      const r = await limiter.tryAcquire('p1', `task-${i}`);
      expect(r.allowed).toBe(true);
    }
    const eleventh = await limiter.tryAcquire('p1', 'task-11');
    expect(eleventh.allowed).toBe(false);
    expect(eleventh.reason).toBe('per_project_limit');
  });

  it('releases the per-task lock when the per-project limit trips', async () => {
    for (let i = 0; i < 10; i++) {
      await limiter.tryAcquire('p1', `task-${i}`);
    }
    const blocked = await limiter.tryAcquire('p1', 'task-11');
    expect(blocked.allowed).toBe(false);

    // Per-project limit blocked us; the per-task lock for task-11 must NOT
    // be held — otherwise the user is double-penalised.
    expect(await redis.get('retry:task:task-11')).toBeNull();
  });

  it('isolates rate-limit state between projects', async () => {
    for (let i = 0; i < 10; i++) {
      await limiter.tryAcquire('p1', `t-${i}`);
    }
    const otherProject = await limiter.tryAcquire('p2', 't1');
    expect(otherProject.allowed).toBe(true);
  });

  it('allows the same task again after the cooldown elapses', async () => {
    await limiter.tryAcquire('p1', 't1');
    redis.advance(60_000); // matches default 60s cooldown
    const second = await limiter.tryAcquire('p1', 't1');
    expect(second.allowed).toBe(true);
  });

  it('resetForTest clears both keys', async () => {
    await limiter.tryAcquire('p1', 't1');
    await limiter.resetForTest('p1', 't1');
    const second = await limiter.tryAcquire('p1', 't1');
    expect(second.allowed).toBe(true);
  });
});
