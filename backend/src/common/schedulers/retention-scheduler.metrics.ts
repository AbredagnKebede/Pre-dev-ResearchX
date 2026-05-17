class RetentionSchedulerMetrics {
  private readonly counters = new Map<string, number>();
  private readonly gauges = new Map<string, number>();

  recordLockResult(result: 'acquired' | 'skipped'): void {
    const key = `retention_scheduler_lock_total{result="${result}"}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
  }

  recordHardDeleteBacklog(count: number): void {
    this.gauges.set('retention_hard_delete_backlog', count);
  }

  snapshot(): Record<string, number> {
    return {
      ...Object.fromEntries(this.counters),
      ...Object.fromEntries(this.gauges),
    };
  }

  resetForTest(): void {
    this.counters.clear();
    this.gauges.clear();
  }
}

export const retentionSchedulerMetrics = new RetentionSchedulerMetrics();
