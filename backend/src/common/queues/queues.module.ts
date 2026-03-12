import { Module } from '@nestjs/common';
import { ResearchQueue } from './research.queue';
import { EmbeddingsQueue } from './embeddings.queue';
import { ExportsQueue } from './exports.queue';
import { MonitoringQueue } from './monitoring.queue';
import { DigestsQueue } from './digests.queue';
import { NotificationQueue } from './notification.queue';
import { RetentionQueue } from './retention.queue';

@Module({
  providers: [
    ResearchQueue,
    EmbeddingsQueue,
    ExportsQueue,
    MonitoringQueue,
    DigestsQueue,
    NotificationQueue,
    RetentionQueue,
  ],
  exports: [
    ResearchQueue,
    EmbeddingsQueue,
    ExportsQueue,
    MonitoringQueue,
    DigestsQueue,
    NotificationQueue,
    RetentionQueue,
  ],
})
export class QueuesModule {}

