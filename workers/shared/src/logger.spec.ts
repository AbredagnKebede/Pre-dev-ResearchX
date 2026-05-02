import { createLogger } from './logger';

describe('StructuredLogger', () => {
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.LOG_LEVEL;
  });

  it('writes JSON logs with base and child context', () => {
    const logger = createLogger('research-worker', {
      correlationId: 'a1111111-1111-1111-1111-111111111111',
    }).child({ researchProjectId: 'project-1' });

    logger.info('Job started', { jobId: 'job-1' });

    const written = String(stdoutSpy.mock.calls[0]![0]);
    const entry = JSON.parse(written);

    expect(entry).toMatchObject({
      level: 'info',
      message: 'Job started',
      worker: 'research-worker',
      correlationId: 'a1111111-1111-1111-1111-111111111111',
      researchProjectId: 'project-1',
      jobId: 'job-1',
    });
    expect(entry.timestamp).toBeDefined();
  });

  it('redacts sensitive fields recursively', () => {
    const logger = createLogger('worker');

    logger.info('Sensitive context', {
      apiKey: 'secret-key',
      nested: { refreshToken: 'refresh-token' },
    });

    const entry = JSON.parse(String(stdoutSpy.mock.calls[0]![0]));

    expect(entry.apiKey).toBe('[REDACTED]');
    expect(entry.nested.refreshToken).toBe('[REDACTED]');
  });

  it('writes errors to stderr and normalizes Error objects', () => {
    const logger = createLogger('worker');

    logger.error('Failed', { error: new Error('boom') });

    expect(stdoutSpy).not.toHaveBeenCalled();
    const entry = JSON.parse(String(stderrSpy.mock.calls[0]![0]));
    expect(entry.level).toBe('error');
    expect(entry.error.message).toBe('boom');
  });

  it('suppresses debug logs unless LOG_LEVEL is debug', () => {
    const logger = createLogger('worker');

    logger.debug('Hidden');
    expect(stdoutSpy).not.toHaveBeenCalled();

    process.env.LOG_LEVEL = 'debug';
    logger.debug('Visible');
    expect(stdoutSpy).toHaveBeenCalledTimes(1);
  });
});
