import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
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
import { SourceNormalizerService } from './retrieval/source-normalizer.service';
import { BraveSearchAdapter } from './retrieval/adapters/brave-search.adapter';
import { WebContentFetcherAdapter } from './retrieval/adapters/web-content-fetcher.adapter';
import { RetrievalOrchestrationService } from './retrieval/retrieval-orchestration.service';

@Module({
  imports: [PrismaModule, LLMModule, ConfigModule],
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
    SourceNormalizerService,
    BraveSearchAdapter,
    WebContentFetcherAdapter,
    RetrievalOrchestrationService,
  ],
  exports: [
    AgentRegistry,
    ProjectManagerAIService,
    ExpertAgentService,
    IntegrationAIService,
  ],
})
export class AIModule {}

