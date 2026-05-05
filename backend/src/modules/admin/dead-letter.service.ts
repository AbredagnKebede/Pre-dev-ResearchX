import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Queue } from 'bullmq';
import { DeadLetterQueue } from '../../common/queues/dead-letter.queue';

interface DeadLetterEntry {
  originalQueue: string;
  originalJobId: string;
  payload: unknown;
  errorMessage: string;
  errorStack?: string;
  attemptsMade: number;
  failedAt: string;
}

export interface DeadLetterSummary {
  jobId: string;
  originalQueue: string;
  originalJobId: string;
  attemptsMade: number;
  failedAt: string;
  errorMessage: string;
}

export interface DeadLetterDetail extends DeadLetterSummary {
  payload: unknown;
  errorStack?: string;
}

export interface ReplayResult {
  jobId: string;
  originalQueue: string;
  reenqueuedAs: string;
  status: 'replayed';
}

@Injectable()
export class DeadLetterService {
  private readonly logger = new Logger(DeadLetterService.name);
  private readonly dlq: Queue;

  constructor(private readonly deadLetterQueue: DeadLetterQueue) {
    this.dlq = deadLetterQueue.queue;
  }

  async list(offset = 0, limit = 20): Promise<{ entries: DeadLetterSummary[]; total: number }> {
    const [jobs, total] = await Promise.all([
      this.dlq.getJobs(['failed', 'waiting', 'completed'], offset, offset + limit - 1),
      this.dlq.count(),
    ]);

    const entries: DeadLetterSummary[] = jobs.map((job) => {
      const data = job.data as DeadLetterEntry;
      return {
        jobId: String(job.id ?? ''),
        originalQueue: data.originalQueue ?? 'unknown',
        originalJobId: data.originalJobId ?? '',
        attemptsMade: data.attemptsMade ?? 0,
        failedAt: data.failedAt ?? '',
        errorMessage: data.errorMessage ?? '',
      };
    });

    return { entries, total };
  }

  async inspect(dlqJobId: string): Promise<DeadLetterDetail> {
    const job = await this.dlq.getJob(dlqJobId);

    if (!job) {
      throw new NotFoundException(`Dead-letter entry not found: ${dlqJobId}`);
    }

    const data = job.data as DeadLetterEntry;

    return {
      jobId: dlqJobId,
      originalQueue: data.originalQueue ?? 'unknown',
      originalJobId: data.originalJobId ?? '',
      attemptsMade: data.attemptsMade ?? 0,
      failedAt: data.failedAt ?? '',
      errorMessage: data.errorMessage ?? '',
      payload: data.payload,
      errorStack: data.errorStack,
    };
  }

  /**
   * Re-enqueues the original payload to its source queue with a fresh attempt budget.
   * The DLQ entry is retained as an audit record — it is NOT removed on replay.
   * A failed replay creates a new DLQ entry, preventing silent loss.
   */
  async replay(dlqJobId: string): Promise<ReplayResult> {
    const detail = await this.inspect(dlqJobId);

    // Reuse the same Redis connection so the replay lands in the correct Redis instance.
    const targetQueue = new Queue(detail.originalQueue, {
      connection: this.deadLetterQueue.getConnection(),
    });

    const reenqueuedJobId = `replay-${detail.originalJobId}-${Date.now()}`;

    try {
      await targetQueue.add('replayed-job', detail.payload, {
        jobId: reenqueuedJobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: { count: 50 },
        removeOnFail: false,
      });
    } finally {
      await targetQueue.close();
    }

    this.logger.log(`Replayed DLQ entry ${dlqJobId} → ${reenqueuedJobId} on ${detail.originalQueue}`);

    return {
      jobId: dlqJobId,
      originalQueue: detail.originalQueue,
      reenqueuedAs: reenqueuedJobId,
      status: 'replayed',
    };
  }
}
