import { Logger } from '@nestjs/common';
import { AgentInitializerService } from './agent-initializer.service';
import { AgentRegistry } from './agent.registry';
import type { LLMAdapterService } from '../llm/services/llm-adapter.service';

describe('AgentInitializerService', () => {
  let registry: AgentRegistry;
  let service: AgentInitializerService;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    registry = new AgentRegistry();
    service = new AgentInitializerService(
      registry,
      {} as unknown as LLMAdapterService
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('should_register_all_nine_expert_agents_on_module_init', () => {
    service.onModuleInit();

    expect(registry.getCount()).toBe(9);
  });

  it('should_register_each_known_agent_id', () => {
    service.onModuleInit();

    const expected = [
      'market_intelligence_ai',
      'finance_ai',
      'engineering_ai',
      'consumer_psychology_ai',
      'legal_policy_ai',
      'marketing_ai',
      'risk_analysis_ai',
      'osint_ai',
      'backup_agent',
    ];

    for (const id of expected) {
      expect(registry.has(id)).toBe(true);
    }
  });

  it('should_register_a_usable_backup_agent_fallback', () => {
    service.onModuleInit();

    const backup = registry.get('backup_agent');
    expect(backup).toBeDefined();
    expect(typeof backup?.execute).toBe('function');
  });
});
