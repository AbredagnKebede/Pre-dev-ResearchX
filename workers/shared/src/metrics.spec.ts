import { MetricsCollector } from './metrics';

describe('MetricsCollector', () => {
  it('exports counters, gauges, and histogram summaries in Prometheus format', () => {
    const collector = new MetricsCollector();

    collector.increment('queue_job_total', { queue_name: 'research-tasks', status: 'success' });
    collector.setGauge('worker_memory_bytes', 1024, { worker_name: 'research-worker' });
    collector.observe('queue_job_duration_seconds', 1, { queue_name: 'research-tasks' });
    collector.observe('queue_job_duration_seconds', 3, { queue_name: 'research-tasks' });

    const output = collector.toPrometheus();

    expect(output).toContain('queue_job_total{queue_name="research-tasks",status="success"} 1');
    expect(output).toContain('worker_memory_bytes{worker_name="research-worker"} 1024');
    expect(output).toContain('queue_job_duration_seconds{queue_name="research-tasks"}_count 2');
  });

  it('sorts labels for stable metric keys and escapes label values', () => {
    const collector = new MetricsCollector();

    collector.increment('llm_call_total', {
      status: 'success',
      provider: 'provider "quoted"',
    });

    expect(collector.toPrometheus()).toContain(
      'llm_call_total{provider="provider \\"quoted\\"",status="success"} 1',
    );
  });

  it('resets all metric state', () => {
    const collector = new MetricsCollector();
    collector.increment('pipeline_completed_total');

    collector.reset();

    expect(collector.toPrometheus()).toBe('');
  });
});
