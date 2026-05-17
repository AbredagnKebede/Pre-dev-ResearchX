import { Module } from '@nestjs/common';
import { QueuesModule } from '../queues/queues.module';
import { DigestSchedulerService } from './digest-scheduler.service';
import { RetentionSchedulerService } from './retention-scheduler.service';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';

@Module({
  imports: [QueuesModule, PrismaModule, RedisModule],
  providers: [DigestSchedulerService, RetentionSchedulerService],
  exports: [DigestSchedulerService, RetentionSchedulerService],
})
export class SchedulersModule {}
