import type { Job, Queue, Worker } from 'bullmq';
import { maybeSendToDeadLetter } from './dead-letter';

type FailedHandler = (job: Job | undefined, err: Error) => void;

interface WorkerFailureListenerArgs {
  worker: Pick<Worker, 'on'>;
  enabled: boolean;
  dlq: Queue;
  queueName: string;
  logFailure: FailedHandler;
  sendToDeadLetter?: typeof maybeSendToDeadLetter;
}

export function registerWorkerFailureListener(args: WorkerFailureListenerArgs): void {
  const sendToDeadLetter = args.sendToDeadLetter ?? maybeSendToDeadLetter;

  args.worker.on('failed', (job, err) => {
    args.logFailure(job, err);
    void sendToDeadLetter({
      enabled: args.enabled,
      dlq: args.dlq,
      job,
      error: err,
      queueName: args.queueName,
    });
  });
}
