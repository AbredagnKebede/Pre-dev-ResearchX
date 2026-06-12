import { Module } from '@nestjs/common';
import { QueuesModule } from '../../common/queues/queues.module';
import { LLMModule } from '../ai/llm/llm.module';
import { DeadLetterController } from './dead-letter.controller';
import { DeadLetterService } from './dead-letter.service';
import { KeyPoolAdminController } from './key-pool-admin.controller';
import { AdminGuard } from './guards/admin.guard';

/**
 * `LLMModule` is imported so the keypool admin controller can inject
 * `LLMKeyPoolService` (which `LLMModule` exports). Keeping the keypool
 * service singleton inside `LLMModule` — rather than redeclaring it here —
 * guarantees the admin controller, the LLM adapter, and the providers all
 * share one instance with one set of in-memory cursors and metrics state.
 */
@Module({
  imports: [QueuesModule, LLMModule],
  controllers: [DeadLetterController, KeyPoolAdminController],
  providers: [DeadLetterService, AdminGuard],
  exports: [DeadLetterService],
})
export class AdminModule {}
