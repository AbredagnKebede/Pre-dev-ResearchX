import { registerWorkerFailureListener } from '../../shared/src/worker-failure-listener';

describe('registerWorkerFailureListener', () => {
  it('logs failures and forwards terminal jobs to the dead-letter helper with queue provenance', () => {
    const handlers = new Map<string, (...args: any[]) => void>();
    const worker = {
      on: jest.fn((event: string, handler: (...args: any[]) => void) => {
        handlers.set(event, handler);
        return worker;
      }),
    };
    const dlq = { add: jest.fn() };
    const logFailure = jest.fn();
    const sendToDeadLetter = jest.fn().mockResolvedValue(true);
    const job = {
      id: 'job-1',
      attemptsMade: 3,
      opts: { attempts: 3 },
      data: { researchProjectId: 'project-1' },
    };
    const error = new Error('failed');

    registerWorkerFailureListener({
      worker: worker as any,
      enabled: true,
      dlq: dlq as any,
      queueName: 'monitoring-scrape',
      logFailure,
      sendToDeadLetter,
    });
    handlers.get('failed')!(job, error);

    expect(logFailure).toHaveBeenCalledWith(job, error);
    expect(sendToDeadLetter).toHaveBeenCalledWith({
      enabled: true,
      dlq,
      job,
      error,
      queueName: 'monitoring-scrape',
    });
  });
});
