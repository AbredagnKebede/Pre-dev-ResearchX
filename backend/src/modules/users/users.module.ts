import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { RetentionQueue } from '../../common/queues/retention.queue';

@Module({
  controllers: [UsersController],
  providers: [UsersService, RetentionQueue],
  exports: [UsersService],
})
export class UsersModule {}

