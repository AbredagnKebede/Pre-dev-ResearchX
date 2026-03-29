import { calculateScoreDeltas } from './score-delta';

describe('calculateScoreDeltas', () => {
  it('tracks score deltas by case, prompt version, and schema version', () => {
    const deltas = calculateScoreDeltas(
      [
        {
          caseId: 'normal-startup-idea',
          promptVersion: 'prompt-v1',
          schemaVersion: 'schema-v1',
          score: 0.82,
        },
      ],
      [
        {
          caseId: 'normal-startup-idea',
          promptVersion: 'prompt-v1',
          schemaVersion: 'schema-v1',
          score: 0.9,
        },
      ],
      0.05,
    );

    expect(deltas[0]).toMatchObject({
      caseId: 'normal-startup-idea',
      promptVersion: 'prompt-v1',
      schemaVersion: 'schema-v1',
      previousScore: 0.9,
      currentScore: 0.82,
      regressed: true,
    });
    expect(deltas[0]!.delta).toBeCloseTo(-0.08);
  });

  it('treats new prompt/schema versions as no-baseline instead of regression', () => {
    const deltas = calculateScoreDeltas(
      [
        {
          caseId: 'normal-startup-idea',
          promptVersion: 'prompt-v2',
          schemaVersion: 'schema-v1',
          score: 0.5,
        },
      ],
      [
        {
          caseId: 'normal-startup-idea',
          promptVersion: 'prompt-v1',
          schemaVersion: 'schema-v1',
          score: 0.9,
        },
      ],
    );

    expect(deltas[0]).toMatchObject({
      previousScore: null,
      delta: null,
      regressed: false,
    });
  });
});
