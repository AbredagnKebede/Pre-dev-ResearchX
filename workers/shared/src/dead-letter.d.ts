import { Queue, type Job } from 'bullmq';
export declare const DEAD_LETTER_QUEUE_NAME = "dead-letter";
export interface DeadLetterEntry {
    originalQueue: string;
    originalJobId: string;
    originalJobName: string;
    payload: unknown;
    payloadHash: string;
    errorMessage: string;
    errorStack?: string;
    errorCode: string;
    failureCause: string;
    correlationId?: string;
    attemptsMade: number;
    failedAt: string;
    replayEligibility: {
        replayable: boolean;
        reason: string;
        logicalIdempotencyKey: string;
    };
}
export declare function buildDeadLetterEntry(job: Job, error: Error, queueName: string): DeadLetterEntry;
export declare function shouldSendToDeadLetter(job: Job | undefined): boolean;
export declare function maybeSendToDeadLetter(args: {
    enabled: boolean;
    dlq: Queue;
    job: Job | undefined;
    error: Error;
    queueName: string;
}): Promise<boolean>;
export declare function sendToDeadLetter(dlq: Queue, job: Job, error: Error, queueName: string): Promise<void>;
//# sourceMappingURL=dead-letter.d.ts.map