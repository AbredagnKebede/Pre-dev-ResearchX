import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from './queue-names';

@Injectable()
export class ResearchQueue implements OnModuleInit, OnModuleDestroy {
  private connection: IORedis;
  public submissionsQueue: Queue;
  public tasksQueue: Queue;
  public synthesisQueue: Queue;
  public pdfQueue: Queue;
  public refinementsQueue: Queue;

  constructor() {
    // Create Redis connection - use REDIS_URL if available, otherwise construct from host/port
    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      this.connection = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
      });
    } else {
      this.connection = new IORedis({
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
        maxRetriesPerRequest: null,
      });
    }

    // Create queues with default job options
    const defaultJobOptions = {
      attempts: 3,
      backoff: {
        type: 'exponential' as const,
        delay: 5000, // 5s, 10s, 20s
      },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 500 },
    };

    this.submissionsQueue = new Queue(QUEUE_NAMES.RESEARCH_SUBMISSIONS, {
      connection: this.connection,
      defaultJobOptions: {
        ...defaultJobOptions,
        attempts: 2, // Override for expensive LLM calls
      },
    });

    this.tasksQueue = new Queue(QUEUE_NAMES.RESEARCH_TASKS, {
      connection: this.connection,
      defaultJobOptions,
    });

    this.synthesisQueue = new Queue(QUEUE_NAMES.RESEARCH_SYNTHESIS, {
      connection: this.connection,
      defaultJobOptions,
    });

    this.pdfQueue = new Queue(QUEUE_NAMES.PDF_GENERATION, {
      connection: this.connection,
      defaultJobOptions: {
        ...defaultJobOptions,
        backoff: {
          type: 'exponential' as const,
          delay: 10000, // 10s, 20s, 40s for PDF generation
        },
      },
    });

    this.refinementsQueue = new Queue(QUEUE_NAMES.RESEARCH_REFINEMENTS, {
      connection: this.connection,
      defaultJobOptions: {
        ...defaultJobOptions,
        attempts: 2, // Override for expensive LLM calls
      },
    });
  }

  async onModuleInit() {
    // Queues are ready to use
    console.log('Research queues initialized');
  }

  async onModuleDestroy() {
    // Close all queues
    await Promise.all([
      this.submissionsQueue.close(),
      this.tasksQueue.close(),
      this.synthesisQueue.close(),
      this.pdfQueue.close(),
      this.refinementsQueue.close(),
    ]);
    await this.connection.quit();
  }
}

