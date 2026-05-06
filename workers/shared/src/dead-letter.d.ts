import { Queue, type Job } from 'bullmq';
export declare const DEAD_LETTER_QUEUE_NAME = "dead-letter";
export interface DeadLetterEntry {
    originalQueue: string;
    originalJobId: string;
    payload: unknown;
    errorMessage: string;
    errorStack?: string;
    attemptsMade: number;
    failedAt: string;
}
export declare function sendToDeadLetter(dlq: Queue, job: Job, error: Error, queueName: string): Promise<void>;
//# sourceMappingURL=dead-letter.d.ts.map