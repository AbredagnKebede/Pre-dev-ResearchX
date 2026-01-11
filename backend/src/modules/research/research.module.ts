import { Module } from '@nestjs/common';
import { ResearchController } from './research.controller';
import { ResearchService } from './research.service';
import { RefinementService } from './services/refinement.service';
import { VectorCleanupService } from './services/vector-cleanup.service';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { QueuesModule } from '../../common/queues/queues.module';
import { S3Module } from '../../common/s3/s3.module';
import { PineconeModule } from '../../common/pinecone/pinecone.module';

@Module({
  imports: [PrismaModule, QueuesModule, S3Module, PineconeModule],
  controllers: [ResearchController],
  providers: [ResearchService, RefinementService, VectorCleanupService],
  exports: [ResearchService],
})
export class ResearchModule {}

