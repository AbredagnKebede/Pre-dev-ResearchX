import { Module } from '@nestjs/common';
import { ProjectManagerAIService } from './services/project-manager-ai.service';
import { ExpertAgentService } from './services/expert-agent.service';
import { IntegrationAIService } from './services/integration-ai.service';
import { AgentRegistry } from './agents/agent.registry';
import { AgentInitializerService } from './agents/agent-initializer.service';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { LLMModule } from './llm/llm.module';
import { ResearchDataRepository } from './services/repositories/research-data.repository';
import { SynthesisOrchestrator } from './services/orchestrators/synthesis.orchestrator';
import { BenchmarkScoreService } from './services/services/benchmark-score.service';
import { ReportFormatter } from './services/formatters/report.formatter';

@Module({
  imports: [PrismaModule, LLMModule],
  providers: [
    AgentRegistry,
    AgentInitializerService,
    ProjectManagerAIService,
    ExpertAgentService,
    // Integration AI Service and its dependencies
    ResearchDataRepository,
    SynthesisOrchestrator,
    BenchmarkScoreService,
    ReportFormatter,
    IntegrationAIService,
  ],
  exports: [
    AgentRegistry,
    ProjectManagerAIService,
    ExpertAgentService,
    IntegrationAIService,
  ],
})
export class AIModule {}

