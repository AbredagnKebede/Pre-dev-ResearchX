import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AgentRegistry } from './agent.registry';
import { ExpertAgent, TaskContext, AgentResult } from './agent.interface';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { MarketIntelligenceAgent } from './implementations/market-intelligence-agent';
import { FinanceAgent } from './implementations/finance-agent';
import { EngineeringAgent } from './implementations/engineering-agent';
import {
  ALL_AGENT_DEFINITIONS,
} from './agent.definitions';

/**
 * Agent Initializer Service
 * Initializes all agents in the registry with real LLM-powered implementations
 */
@Injectable()
export class AgentInitializerService implements OnModuleInit {
  private readonly logger = new Logger(AgentInitializerService.name);

  constructor(
    private readonly agentRegistry: AgentRegistry,
    private readonly llmAdapter: LLMAdapterService,
  ) {}

  onModuleInit() {
    this.initializeAgents();
  }

  private initializeAgents(): void {
    this.logger.log('Initializing expert agents...');

    const agents: ExpertAgent[] = [];

    // Initialize real agent implementations
    const marketIntelligenceAgent = new MarketIntelligenceAgent(
      this.llmAdapter,
    );
    agents.push(marketIntelligenceAgent);

    const financeAgent = new FinanceAgent(this.llmAdapter);
    agents.push(financeAgent);

    const engineeringAgent = new EngineeringAgent(this.llmAdapter);
    agents.push(engineeringAgent);

    // For remaining agents, create mock implementations temporarily
    // TODO: Replace with real implementations in later phases
    const remainingAgentDefs = ALL_AGENT_DEFINITIONS.filter(
      (def) =>
        def.id !== 'market_intelligence_ai' &&
        def.id !== 'finance_ai' &&
        def.id !== 'engineering_ai',
    );

    const mockAgents: ExpertAgent[] = remainingAgentDefs.map((def) => ({
      ...def,
      execute: this.createMockExecutor(def.id),
    }));

    agents.push(...mockAgents);

    this.agentRegistry.registerAll(agents);

    const realAgentCount = agents.length - mockAgents.length;
    this.logger.log(
      `Initialized ${this.agentRegistry.getCount()} expert agents (${realAgentCount} real, ${mockAgents.length} mock)`,
    );
  }

  private createMockExecutor(agentId: string): (context: TaskContext) => Promise<AgentResult> {
    return async (context: TaskContext): Promise<AgentResult> => {
      this.logger.debug(`Mock executor called for agent ${agentId}, task: ${context.task_name}`);

      switch (agentId) {
        case 'market_intelligence_ai':
          return {
            result_data: {
              competitors: [
                {
                  name: 'Competitor A',
                  market_share: '15%',
                  strengths: ['Brand recognition', 'Large user base'],
                },
                {
                  name: 'Competitor B',
                  market_share: '12%',
                  strengths: ['Innovation', 'Pricing'],
                },
                {
                  name: 'Competitor C',
                  market_share: '8%',
                  strengths: ['Niche focus', 'Quality'],
                },
              ],
              market_size: '$2.5B',
              growth_rate: '15% YoY',
              market_gaps: [
                'User experience',
                'Mobile optimization',
                'Integration capabilities',
              ],
            },
            markdown_report: `# Market Intelligence Analysis

## Executive Summary
The market analysis reveals a competitive landscape with three major players controlling approximately 35% of the market share. The market is growing at 15% YoY, indicating strong potential for new entrants.

## Competitive Landscape

### Competitor A
- **Market Share:** 15%
- **Strengths:**
  - Brand recognition
  - Large user base

### Competitor B
- **Market Share:** 12%
- **Strengths:**
  - Innovation
  - Pricing

### Competitor C
- **Market Share:** 8%
- **Strengths:**
  - Niche focus
  - Quality

## Market Opportunities
Identified market gaps include:
1. User experience improvements
2. Mobile optimization
3. Integration capabilities

## Conclusion
The market presents viable opportunities for new entrants, particularly in areas where existing competitors have gaps.`,
          };

        case 'finance_ai':
          return {
            result_data: {
              startup_costs: {
                initial_investment: '$50,000',
                monthly_operating: '$15,000',
                break_even_months: 12,
              },
              revenue_projections: {
                year_1: '$180,000',
                year_2: '$450,000',
                year_3: '$900,000',
              },
              funding_options: ['Bootstrapping', 'Angel investment', 'Seed round'],
              profitability_timeline: '18 months',
            },
            markdown_report: `# Financial Feasibility Study

## Startup Costs

### Initial Investment
- **Total:** $50,000
- **Breakdown:**
  - Development: $30,000
  - Marketing: $10,000
  - Operations: $10,000

### Monthly Operating Costs
- **Total:** $15,000
- **Breakdown:**
  - Salaries: $10,000
  - Infrastructure: $3,000
  - Marketing: $2,000

### Break-Even Analysis
- **Projected Break-Even:** 12 months
- **Profitability Timeline:** 18 months

## Revenue Projections

| Year | Projected Revenue |
|------|-------------------|
| Year 1 | $180,000 |
| Year 2 | $450,000 |
| Year 3 | $900,000 |

## Funding Options
1. **Bootstrapping:** Self-funded, full control
2. **Angel Investment:** $100K-$500K, mentorship
3. **Seed Round:** $500K-$2M, rapid scaling

## Conclusion
The financial model demonstrates viability with a clear path to profitability within 18 months.`,
          };

        case 'engineering_ai':
          return {
            result_data: {
              tech_stack: {
                frontend: ['React', 'TypeScript', 'Tailwind CSS'],
                backend: ['Node.js', 'NestJS', 'PostgreSQL'],
                infrastructure: ['AWS', 'Docker', 'Redis'],
              },
              development_timeline: {
                mvp: '3 months',
                full_product: '6 months',
              },
              team_requirements: {
                developers: 2,
                designers: 1,
                devops: 0.5,
              },
              technical_risks: ['Scalability challenges', 'Third-party API dependencies'],
            },
            markdown_report: `# Technical Feasibility Assessment

## Recommended Tech Stack

### Frontend
- **Framework:** React 18 with TypeScript
- **Styling:** Tailwind CSS
- **State Management:** Zustand

### Backend
- **Runtime:** Node.js 20 LTS
- **Framework:** NestJS
- **Database:** PostgreSQL 15

### Infrastructure
- **Cloud Provider:** AWS
- **Containerization:** Docker
- **Caching:** Redis

## Development Timeline

### MVP Development
- **Duration:** 3 months
- **Scope:** Core features only

### Full Product
- **Duration:** 6 months
- **Scope:** Complete feature set

## Team Requirements
- **Developers:** 2 full-time
- **Designers:** 1 full-time
- **DevOps:** 0.5 FTE (part-time)

## Technical Risks
1. **Scalability Challenges:** May require architecture adjustments as user base grows
2. **Third-party API Dependencies:** External service reliability

## Conclusion
The proposed tech stack is proven and well-documented, making development feasible with the recommended team structure.`,
          };

        default:
          return {
            result_data: {
              analysis: 'General analysis completed',
              findings: ['Finding 1', 'Finding 2', 'Finding 3'],
            },
            markdown_report: `# ${context.task_name}

## Analysis
General analysis has been completed for this task.

## Findings
1. Finding 1
2. Finding 2
3. Finding 3

## Conclusion
Task completed successfully.`,
          };
      }
    };
  }
}

