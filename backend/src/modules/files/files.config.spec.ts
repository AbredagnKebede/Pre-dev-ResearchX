import { readPositiveIntegerEnv } from './files.config';

describe('files config helpers', () => {
  const envName = 'FILES_TEST_INTEGER';
  const originalValue = process.env[envName];

  afterEach(() => {
    if (originalValue === undefined) {
      delete process.env[envName];
    } else {
      process.env[envName] = originalValue;
    }
  });

  it('uses fallback for missing, invalid, and non-positive values', () => {
    delete process.env[envName];
    expect(readPositiveIntegerEnv(envName, 12)).toBe(12);

    process.env[envName] = 'not-a-number';
    expect(readPositiveIntegerEnv(envName, 12)).toBe(12);

    process.env[envName] = '0';
    expect(readPositiveIntegerEnv(envName, 12)).toBe(12);
  });

  it('parses positive integer environment values', () => {
    process.env[envName] = '42';

    expect(readPositiveIntegerEnv(envName, 12)).toBe(42);
  });
});
