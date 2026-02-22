import { Module } from '@nestjs/common';
import { QueuesModule } from '../queues/queues.module';
import { DigestSchedulerService } from './digest-scheduler.service';

@Module({
  imports: [QueuesModule],
  providers: [DigestSchedulerService],
  exports: [DigestSchedulerService],
})
export class SchedulersModule {}
