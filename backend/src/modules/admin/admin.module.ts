import { Module } from '@nestjs/common';
import { QueuesModule } from '../../common/queues/queues.module';
import { DeadLetterController } from './dead-letter.controller';
import { DeadLetterService } from './dead-letter.service';

@Module({
  imports: [QueuesModule],
  controllers: [DeadLetterController],
  providers: [DeadLetterService],
  exports: [DeadLetterService],
})
export class AdminModule {}
