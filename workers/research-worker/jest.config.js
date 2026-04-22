module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/../shared/src'],
  moduleNameMapper: {
    '^@workers/shared/(.*)$': '<rootDir>/../shared/src/$1',
    '^@backend/(.*)$': '<rootDir>/../../backend/src/$1',
  },
  testMatch: ['**/*.spec.ts'],
};
