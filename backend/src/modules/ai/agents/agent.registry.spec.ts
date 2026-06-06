import { Logger } from '@nestjs/common';
import { AgentRegistry } from './agent.registry';
import type { ExpertAgent } from './agent.interface';

function makeAgent(overrides: Partial<ExpertAgent> = {}): ExpertAgent {
  return {
    id: overrides.id ?? 'market_intelligence_ai',
    name: overrides.name ?? 'Market Intelligence AI',
    description: overrides.description ?? 'Market research',
    capabilities: overrides.capabilities ?? ['market_analysis'],
    knowledgeSources: overrides.knowledgeSources ?? ['db'],
    outputSchema: overrides.outputSchema ?? {
      result_data: {},
      markdown_sections: ['## Market'],
    },
    coverageTags: overrides.coverageTags,
    execute: overrides.execute ?? jest.fn(),
  };
}

describe('AgentRegistry', () => {
  let registry: AgentRegistry;

  beforeEach(() => {
    registry = new AgentRegistry();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('register', () => {
    it('should_store_agent_retrievable_by_id', () => {
      const agent = makeAgent();
      registry.register(agent);

      expect(registry.get(agent.id)).toBe(agent);
      expect(registry.getCount()).toBe(1);
    });

    it('should_warn_and_overwrite_when_registering_duplicate_id', () => {
      const warn = jest.spyOn(Logger.prototype, 'warn');
      const first = makeAgent({ name: 'First' });
      const second = makeAgent({ name: 'Second' });

      registry.register(first);
      registry.register(second);

      expect(registry.get(first.id)).toBe(second);
      expect(registry.getCount()).toBe(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('already registered')
      );
    });
  });

  describe('registerAll', () => {
    it('should_register_every_agent_in_the_list', () => {
      registry.registerAll([makeAgent({ id: 'a' }), makeAgent({ id: 'b' })]);

      expect(registry.getCount()).toBe(2);
      expect(registry.getAgentIds()).toEqual(['a', 'b']);
    });
  });

  describe('get / has / validateAgent', () => {
    it('should_return_undefined_for_unknown_agent', () => {
      expect(registry.get('nope')).toBeUndefined();
      expect(registry.has('nope')).toBe(false);
    });

    it('should_validate_known_agent_as_true', () => {
      registry.register(makeAgent({ id: 'known' }));
      expect(registry.validateAgent('known')).toBe(true);
    });

    it('should_warn_and_return_false_for_unknown_agent', () => {
      const warn = jest.spyOn(Logger.prototype, 'warn');
      expect(registry.validateAgent('ghost')).toBe(false);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('ghost'));
    });
  });

  describe('getMetadata', () => {
    it('should_return_metadata_without_execute_function', () => {
      const agent = makeAgent({ coverageTags: ['market'] });
      registry.register(agent);

      const metadata = registry.getMetadata(agent.id);

      expect(metadata).toEqual({
        id: agent.id,
        name: agent.name,
        description: agent.description,
        capabilities: agent.capabilities,
        knowledgeSources: agent.knowledgeSources,
        outputSchema: agent.outputSchema,
        coverageTags: ['market'],
      });
      expect(metadata).not.toHaveProperty('execute');
    });

    it('should_return_undefined_metadata_for_unknown_agent', () => {
      expect(registry.getMetadata('missing')).toBeUndefined();
    });
  });

  describe('getAll / getAllMetadata', () => {
    it('should_return_all_registered_agents_and_their_metadata', () => {
      registry.registerAll([makeAgent({ id: 'a' }), makeAgent({ id: 'b' })]);

      expect(registry.getAll()).toHaveLength(2);
      expect(registry.getAllMetadata().map(m => m.id)).toEqual(['a', 'b']);
    });
  });

  describe('getByCapability', () => {
    it('should_match_capability_case_insensitively_and_partially', () => {
      registry.register(
        makeAgent({ id: 'fin', capabilities: ['Financial Modeling'] })
      );
      registry.register(
        makeAgent({ id: 'mkt', capabilities: ['market_analysis'] })
      );

      const matches = registry.getByCapability('financial');

      expect(matches.map(a => a.id)).toEqual(['fin']);
    });

    it('should_return_empty_array_when_no_capability_matches', () => {
      registry.register(makeAgent({ id: 'mkt' }));
      expect(registry.getByCapability('legal')).toEqual([]);
    });
  });
});
