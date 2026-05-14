import { Module } from '@nestjs/common';
import { ResearchController } from './research.controller';
import { ResearchService } from './research.service';
import { RefinementService } from './services/refinement.service';
import { VectorCleanupService } from './services/vector-cleanup.service';
import { RetryRateLimiter } from './services/retry-rate-limiter.service';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { QueuesModule } from '../../common/queues/queues.module';
import { S3Module } from '../../common/s3/s3.module';
import { PineconeModule } from '../../common/pinecone/pinecone.module';
import { RedisModule } from '../../common/redis/redis.module';
import { BillingModule } from '../billing/billing.module';
import { SafetyService } from '../ai/safety/safety.service';
import { ResearchAccessModule } from '../research-access/research-access.module';

@Module({
  imports: [
    PrismaModule,
    QueuesModule,
    S3Module,
    PineconeModule,
    RedisModule,
    BillingModule,
    ResearchAccessModule,
  ],
  controllers: [ResearchController],
  providers: [
    ResearchService,
    RefinementService,
    VectorCleanupService,
    RetryRateLimiter,
    SafetyService,
  ],
  exports: [ResearchService],
})
export class ResearchModule {}

