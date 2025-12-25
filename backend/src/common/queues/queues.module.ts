import { Module } from '@nestjs/common';
import { ResearchQueue } from './research.queue';

@Module({
  providers: [ResearchQueue],
  exports: [ResearchQueue],
})
export class QueuesModule {}

