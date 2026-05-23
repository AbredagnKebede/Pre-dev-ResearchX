import { getMaxTaskAttempts } from './task-attempts.config';

describe('getMaxTaskAttempts', () => {
  it('uses the shared default when MAX_TASK_ATTEMPTS is unset', () => {
    expect(getMaxTaskAttempts({} as NodeJS.ProcessEnv)).toBe(5);
  });

  it('reads MAX_TASK_ATTEMPTS from the provided environment', () => {
    expect(
      getMaxTaskAttempts({ MAX_TASK_ATTEMPTS: '7' } as NodeJS.ProcessEnv)
    ).toBe(7);
  });

  it('falls back to the shared default for invalid values', () => {
    expect(
      getMaxTaskAttempts({ MAX_TASK_ATTEMPTS: '0' } as NodeJS.ProcessEnv)
    ).toBe(5);
    expect(
      getMaxTaskAttempts({ MAX_TASK_ATTEMPTS: 'abc' } as NodeJS.ProcessEnv)
    ).toBe(5);
  });
});
