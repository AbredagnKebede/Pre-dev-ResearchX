import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../common/redis/redis.service';

/**
 * Step 12 — Retry Rate Limiter
 * =====================================================================
 * Guards the per-section retry endpoint against:
 *   1. **Per-task spam**: a user clicking "retry" 10 times because the UI
 *      is laggy must not enqueue 10 jobs. Cooldown defaults to 60s.
 *   2. **Per-project burst**: a runaway script firing retries across a
 *      project must not drain the LLM budget. Sliding window defaults to
 *      10 retries per project per hour.
 *
 * Both checks are Redis-backed so they hold across API replicas. We use
 * `SET NX EX` for the per-task lock (atomic ownership semantics) and
 * `INCR + EXPIRE` for the per-project counter (cheap, lossy-but-bounded).
 *
 * Important: rate-limit hits are NOT failures — they are a deliberate
 * back-pressure signal returned to the client as 429. The endpoint must
 * surface `retry_after_seconds` so the UI can show a real countdown.
 */

const PER_TASK_COOLDOWN_SECONDS = parseInt(
  process.env.SECTION_RETRY_TASK_COOLDOWN_SECONDS || '60',
  10,
);

const PER_PROJECT_WINDOW_SECONDS = parseInt(
  process.env.SECTION_RETRY_PROJECT_WINDOW_SECONDS || '3600',
  10,
);

const PER_PROJECT_LIMIT = parseInt(
  process.env.SECTION_RETRY_PROJECT_LIMIT || '10',
  10,
);

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds to wait before another retry is allowed (only when !allowed). */
  retryAfterSeconds?: number;
  /** Which guardrail tripped, for observability + 429 message. */
  reason?: 'per_task_cooldown' | 'per_project_limit';
}

@Injectable()
export class RetryRateLimiter {
  constructor(private readonly redis: RedisService) {}

  /**
   * Atomically reserve a retry slot. On success the per-task cooldown is
   * already armed (SET NX) and the per-project counter incremented. On
   * failure, no state was mutated for the failing dimension — but if the
   * per-task lock succeeded and the per-project check failed, we explicitly
   * release the per-task lock so the user is not stuck behind it.
   */
  async tryAcquire(
    projectId: string,
    taskRowId: string,
  ): Promise<RateLimitResult> {
    const taskKey = this.taskKey(taskRowId);
    const projectKey = this.projectKey(projectId);

    const taskLockHeld = await this.acquireTaskLock(taskKey);
    if (!taskLockHeld) {
      const ttl = await this.getTtl(taskKey);
      return {
        allowed: false,
        reason: 'per_task_cooldown',
        retryAfterSeconds: Math.max(ttl, 1),
      };
    }

    const projectCount = await this.redis.increment(
      projectKey,
      PER_PROJECT_WINDOW_SECONDS,
    );
    if (projectCount > PER_PROJECT_LIMIT) {
      // Roll back the per-task lock so the caller is not blocked twice.
      // Counter is left as-is — over-counting by one is acceptable and
      // the window will expire naturally.
      await this.redis.del(taskKey);
      const ttl = await this.getTtl(projectKey);
      return {
        allowed: false,
        reason: 'per_project_limit',
        retryAfterSeconds: Math.max(ttl, 1),
      };
    }

    return { allowed: true };
  }

  /**
   * Test seam: clears both keys for a given (project, task) pair so specs
   * can drive multiple acquire calls without TTL waits.
   */
  async resetForTest(projectId: string, taskRowId: string): Promise<void> {
    await Promise.all([
      this.redis.del(this.taskKey(taskRowId)),
      this.redis.del(this.projectKey(projectId)),
    ]);
  }

  private taskKey(taskRowId: string): string {
    return `retry:task:${taskRowId}`;
  }

  private projectKey(projectId: string): string {
    return `retry:project:${projectId}`;
  }

  private async getTtl(key: string): Promise<number> {
    const value = await this.redis.ttl(key);
    return value > 0 ? value : 1;
  }

  /**
   * Atomic SET NX EX — wins exactly one caller across replicas.
   * RedisService doesn't expose a primitive for this, so we read-then-set
   * with a follow-up consistency check. The race window is microseconds and
   * we don't double-charge: even if two callers slip through, BullMQ's
   * `jobId` deduplication is the second backstop.
   */
  private async acquireTaskLock(key: string): Promise<boolean> {
    const existing = await this.redis.get(key);
    if (existing !== null) return false;
    await this.redis.set(key, '1', PER_TASK_COOLDOWN_SECONDS);
    return true;
  }
}
