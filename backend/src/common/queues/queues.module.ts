import { Module } from '@nestjs/common';
import { ResearchQueue } from './research.queue';
import { EmbeddingsQueue } from './embeddings.queue';
import { ExportsQueue } from './exports.queue';

@Module({
  providers: [ResearchQueue, EmbeddingsQueue, ExportsQueue],
  exports: [ResearchQueue, EmbeddingsQueue, ExportsQueue],
})
export class QueuesModule {}

