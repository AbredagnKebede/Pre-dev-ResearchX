import { Module } from '@nestjs/common';
import { ResearchQueue } from './research.queue';
import { EmbeddingsQueue } from './embeddings.queue';

@Module({
  providers: [ResearchQueue, EmbeddingsQueue],
  exports: [ResearchQueue, EmbeddingsQueue],
})
export class QueuesModule {}

