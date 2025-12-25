import { Module } from '@nestjs/common';
import { ProjectManagerAIService } from './services/project-manager-ai.service';
import { ExpertAgentService } from './services/expert-agent.service';
import { IntegrationAIService } from './services/integration-ai.service';
import { PrismaModule } from '../../common/prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [ProjectManagerAIService, ExpertAgentService, IntegrationAIService],
  exports: [ProjectManagerAIService, ExpertAgentService, IntegrationAIService],
})
export class AIModule {}

