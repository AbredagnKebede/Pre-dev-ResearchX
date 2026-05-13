import { fitTasksToSynthesisBudget } from './synthesis-input-compaction';
import type { TaskData } from '../types/integration-ai.types';

function makeTask(overrides: Partial<TaskData> = {}): TaskData {
  return {
    id: overrides.id ?? 'task-1',
    taskId: overrides.taskId ?? 'ST-001',
    taskName: overrides.taskName ?? 'Market Analysis',
    assignedAgent: overrides.assignedAgent ?? 'market_intelligence_ai',
    markdownReport:
      overrides.markdownReport ?? '## Market Analysis\nDemand is growing.',
    resultData: overrides.resultData ?? {
      claims: [
        {
          claim: 'Demand is increasing in the cited market.',
          confidence: 'high',
          evidence_ids: ['src-1'],
        },
      ],
      sources: [
        {
          id: 'src-1',
          title: 'Market demand source',
          url: 'https://example.com/source',
          retrieved_at: '2026-05-09T00:00:00.000Z',
        },
      ],
    },
  };
}

describe('fitTasksToSynthesisBudget', () => {
  it('leaves already-small inputs unchanged and records exact metadata', () => {
    const task = makeTask();

    const result = fitTasksToSynthesisBudget([task], 24000);

    expect(result.tasks).toBeInstanceOf(Array);
    expect(result.tasks[0]).toBe(task);
    expect(result.metadata).toMatchObject({
      input_truncated: false,
      compacted_token_estimate: result.metadata.input_token_estimate,
      token_budget: 24000,
      truncation_ratio: 1,
      preserved_evidence: true,
      severe_truncation: false,
    });
  });

  it('normalizes invalid token budgets instead of producing NaN metadata', () => {
    const result = fitTasksToSynthesisBudget([makeTask()], Number.NaN);

    expect(result.metadata.token_budget).toBe(24000);
    expect(result.metadata.truncation_ratio).toBe(1);
    expect(result.metadata.compacted_token_estimate).toBeGreaterThan(0);
  });

  it('distinguishes mild budget compaction from severe information loss', () => {
    const task = makeTask({
      markdownReport: [
        '## Market Analysis',
        ...Array.from(
          { length: 80 },
          (_, index) => `Market finding paragraph ${index}.`
        ),
        'Recommendation: use evidence-backed launch sequencing.',
      ].join('\n'),
    });
    const baseline = fitTasksToSynthesisBudget([task], 999999);
    const mildBudget = Math.floor(baseline.metadata.input_token_estimate * 0.8);

    const result = fitTasksToSynthesisBudget([task], mildBudget);

    expect(result.metadata.input_truncated).toBe(true);
    expect(result.metadata.compacted_token_estimate).toBeLessThanOrEqual(
      result.metadata.token_budget
    );
    expect(result.metadata.truncation_ratio).toBeGreaterThanOrEqual(0.65);
    expect(result.metadata.severe_truncation).toBe(false);
  });

  it('compacts large reports iteratively and preserves high-value evidence lines', () => {
    const report = [
      '## Market Analysis',
      'Opening context that should remain visible.',
      ...Array.from(
        { length: 220 },
        (_, index) => `Generic filler paragraph ${index}.`
      ),
      'Recommendation: prioritize channels with high conversion evidence.',
      'Final conclusion: staged rollout reduces market risk.',
    ].join('\n');

    const result = fitTasksToSynthesisBudget(
      [makeTask({ markdownReport: report })],
      900
    );

    expect(result.metadata.input_truncated).toBe(true);
    expect(result.metadata.compacted_token_estimate).toBeLessThanOrEqual(
      result.metadata.token_budget
    );
    expect(result.tasks[0]?.markdownReport).toContain(
      'section compacted for synthesis'
    );
    expect(result.tasks[0]?.markdownReport).toContain(
      'Recommendation: prioritize channels'
    );
    expect(result.tasks[0]?.resultData).toEqual(
      expect.objectContaining({
        claims: expect.any(Array),
      })
    );
  });

  it('marks severe truncation when the minimum preserved context still exceeds the budget', () => {
    const tasks = Array.from({ length: 12 }, (_, index) =>
      makeTask({
        id: `task-${index}`,
        taskId: `ST-${String(index).padStart(3, '0')}`,
        markdownReport: [
          `## Section ${index}`,
          ...Array.from(
            { length: 60 },
            (_, line) => `Generic paragraph ${index}-${line}.`
          ),
          `Risk: section ${index} contains a material execution dependency.`,
        ].join('\n'),
      })
    );

    const result = fitTasksToSynthesisBudget(tasks, 120);

    expect(result.metadata.input_truncated).toBe(true);
    expect(result.metadata.severe_truncation).toBe(true);
    expect(result.metadata.preserved_evidence).toBe(false);
  });
});
