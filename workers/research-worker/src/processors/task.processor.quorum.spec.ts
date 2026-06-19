import { computeSynthesisQuorum } from './task.processor';

describe('computeSynthesisQuorum', () => {
  it('requires the sole task for single-task projects', () => {
    expect(computeSynthesisQuorum(1)).toBe(1);
  });

  it('uses ceil(total * default ratio) for multi-task projects (7 → 5 at 0.6)', () => {
    expect(computeSynthesisQuorum(7)).toBe(5);
  });

  it('honors RESEARCH_SYNTHESIS_MIN_RATIO overrides when the module reloads', () => {
    const previousRatio = process.env.RESEARCH_SYNTHESIS_MIN_RATIO;
    process.env.RESEARCH_SYNTHESIS_MIN_RATIO = '0.75';
    jest.isolateModules(() => {
      const { computeSynthesisQuorum: quorum } = require('./task.processor');
      expect(quorum(4)).toBe(3);
    });
    if (previousRatio === undefined) {
      delete process.env.RESEARCH_SYNTHESIS_MIN_RATIO;
    } else {
      process.env.RESEARCH_SYNTHESIS_MIN_RATIO = previousRatio;
    }
  });

  it('never returns below 1 when total > 1', () => {
    const previousRatio = process.env.RESEARCH_SYNTHESIS_MIN_RATIO;
    process.env.RESEARCH_SYNTHESIS_MIN_RATIO = '0.01';
    jest.isolateModules(() => {
      const { computeSynthesisQuorum: quorum } = require('./task.processor');
      expect(quorum(2)).toBe(1);
    });
    if (previousRatio === undefined) {
      delete process.env.RESEARCH_SYNTHESIS_MIN_RATIO;
    } else {
      process.env.RESEARCH_SYNTHESIS_MIN_RATIO = previousRatio;
    }
  });
});
