import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { LLMModule } from '../ai/llm/llm.module';
import { PineconeModule } from '../../common/pinecone/pinecone.module';
import { CollaborationModule } from '../collaboration/collaboration.module';
import { BillingModule } from '../billing/billing.module';
import { ChatService } from './services/chat.service';
import { ChatController } from './controllers/chat.controller';

@Module({
  imports: [
    PrismaModule,
    LLMModule,
    PineconeModule,
    CollaborationModule,
    BillingModule,
  ],
  providers: [ChatService],
  controllers: [ChatController],
  exports: [ChatService],
})
export class ChatModule {}
