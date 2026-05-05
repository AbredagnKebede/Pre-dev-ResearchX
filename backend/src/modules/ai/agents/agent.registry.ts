import { Injectable, Logger } from '@nestjs/common';
import { ExpertAgent, AgentMetadata } from './agent.interface';

/**
 * Agent Registry
 * Central registry for all expert AI agents
 * Provides agent discovery, validation, and metadata access
 */
@Injectable()
export class AgentRegistry {
  private readonly logger = new Logger(AgentRegistry.name);
  private readonly agents: Map<string, ExpertAgent> = new Map();

  /**
   * Register an agent in the registry
   */
  register(agent: ExpertAgent): void {
    if (this.agents.has(agent.id)) {
      this.logger.warn(`Agent ${agent.id} is already registered, overwriting`);
    }

    this.agents.set(agent.id, agent);
    this.logger.debug(`Registered agent: ${agent.id} - ${agent.name}`);
  }

  /**
   * Register multiple agents at once
   */
  registerAll(agents: ExpertAgent[]): void {
    agents.forEach((agent) => this.register(agent));
  }

  /**
   * Get an agent by ID
   */
  get(agentId: string): ExpertAgent | undefined {
    return this.agents.get(agentId);
  }

  /**
   * Get all registered agents
   */
  getAll(): ExpertAgent[] {
    return Array.from(this.agents.values());
  }

  /**
   * Get agent metadata (without execute function)
   */
  getMetadata(agentId: string): AgentMetadata | undefined {
    const agent = this.agents.get(agentId);
    if (!agent) {
      return undefined;
    }

    return {
      id: agent.id,
      name: agent.name,
      description: agent.description,
      capabilities: agent.capabilities,
      knowledgeSources: agent.knowledgeSources,
      outputSchema: agent.outputSchema,
      coverageTags: agent.coverageTags,
    };
  }

  /**
   * Get all agent metadata
   */
  getAllMetadata(): AgentMetadata[] {
    return this.getAll().map((agent) => this.getMetadata(agent.id)!);
  }

  /**
   * Get agents by capability
   */
  getByCapability(capability: string): ExpertAgent[] {
    return this.getAll().filter((agent) =>
      agent.capabilities.some(
        (cap) => cap.toLowerCase().includes(capability.toLowerCase()),
      ),
    );
  }

  /**
   * Check if an agent is registered
   */
  has(agentId: string): boolean {
    return this.agents.has(agentId);
  }

  /**
   * Validate agent ID exists
   */
  validateAgent(agentId: string): boolean {
    const exists = this.has(agentId);
    if (!exists) {
      this.logger.warn(`Agent ${agentId} not found in registry`);
    }
    return exists;
  }

  /**
   * Get list of all agent IDs
   */
  getAgentIds(): string[] {
    return Array.from(this.agents.keys());
  }

  /**
   * Get agent count
   */
  getCount(): number {
    return this.agents.size;
  }
}

