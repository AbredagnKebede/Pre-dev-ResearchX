import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AgentRegistry } from './agent.registry';
import { ExpertAgent } from './agent.interface';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { MarketIntelligenceAgent } from './implementations/market-intelligence-agent';
import { FinanceAgent } from './implementations/finance-agent';
import { EngineeringAgent } from './implementations/engineering-agent';
import { ConsumerPsychologyAgent } from './implementations/consumer-psychology-agent';
import { LegalPolicyAgent } from './implementations/legal-policy-agent';
import { MarketingAgent } from './implementations/marketing-agent';
import { RiskAnalysisAgent } from './implementations/risk-analysis-agent';
import { OsintAgent } from './implementations/osint-agent';
import { BackupAgent } from './implementations/backup-agent';

/**
 * Agent Initializer Service
 * Initializes all agents in the registry with real LLM-powered implementations
 */
@Injectable()
export class AgentInitializerService implements OnModuleInit {
  private readonly logger = new Logger(AgentInitializerService.name);

  constructor(
    private readonly agentRegistry: AgentRegistry,
    private readonly llmAdapter: LLMAdapterService
  ) {}

  onModuleInit() {
    this.initializeAgents();
  }

  private initializeAgents(): void {
    this.logger.log('Initializing expert agents...');

    const agents: ExpertAgent[] = [];

    // Initialize real agent implementations
    const marketIntelligenceAgent = new MarketIntelligenceAgent(
      this.llmAdapter
    );
    agents.push(marketIntelligenceAgent);

    const financeAgent = new FinanceAgent(this.llmAdapter);
    agents.push(financeAgent);

    const engineeringAgent = new EngineeringAgent(this.llmAdapter);
    agents.push(engineeringAgent);

    const consumerPsychologyAgent = new ConsumerPsychologyAgent(
      this.llmAdapter
    );
    agents.push(consumerPsychologyAgent);

    const legalPolicyAgent = new LegalPolicyAgent(this.llmAdapter);
    agents.push(legalPolicyAgent);

    const marketingAgent = new MarketingAgent(this.llmAdapter);
    agents.push(marketingAgent);

    const riskAnalysisAgent = new RiskAnalysisAgent(this.llmAdapter);
    agents.push(riskAnalysisAgent);

    const osintAgent = new OsintAgent(this.llmAdapter);
    agents.push(osintAgent);

    const backupAgent = new BackupAgent(this.llmAdapter);
    agents.push(backupAgent);

    this.agentRegistry.registerAll(agents);

    this.logger.log(
      `Initialized ${this.agentRegistry.getCount()} expert agents (all real implementations)`
    );
  }
}
