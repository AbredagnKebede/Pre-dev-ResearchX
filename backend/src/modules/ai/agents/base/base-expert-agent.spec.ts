import { z } from 'zod';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from './base-expert-agent.interface';
import { LLMSchemaValidationError, LLMOutputValidationError } from '../../llm/errors/llm.errors';

// The schema registry is a Record<string, z.ZodSchema>; we monkey-patch in a
// dedicated test agent ID so we exercise base-agent behaviour without coupling
// to any production agent's schema definition.
import { AGENT_OUTPUT_SCHEMAS } from '../../validation/schemas/agent-output.schemas';
import { agentValidationMetrics } from '../../validation/agent-validation-metrics';

const TEST_AGENT_ID = '__base_agent_spec__';

const TestSchema = z.object({
  required_field: z.string().min(1),
});

// Per-test stub agent classes are constructed inline so we can reload the
// base class fresh inside each spec (jest.resetModules() invalidates closures).
function makeContext(): TaskContext {
  return {
    task_id: 'T-1',
    task_name: 'Stub task',
    assigned_agent: TEST_AGENT_ID,
    research_project_id: 'P-1',
  };
}

function makeStubLLM(content: string) {
  return {
    chat: jest.fn(async () => ({
      content,
      provider: 'google' as const,
      model: 'gemini-test',
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })),
  };
}

describe('BaseExpertAgent (Step 9 — flag-gated 3-stage Zod migration)', () => {
  beforeEach(() => {
    AGENT_OUTPUT_SCHEMAS[TEST_AGENT_ID] = TestSchema;
    agentValidationMetrics.resetForTest();
    jest.resetModules();
  });

  afterEach(() => {
    delete AGENT_OUTPUT_SCHEMAS[TEST_AGENT_ID];
    delete process.env.RESILIENCE_V1_ZOD_STAGE_2;
    delete process.env.RESILIENCE_V1_ZOD_STAGE_3;
  });

  it('Stage 9a/default: Zod failure is non-blocking (warn-only)', async () => {
    // Ensure stage 3 is OFF — flags are read at module load so we re-import.
    delete process.env.RESILIENCE_V1_ZOD_STAGE_3;
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } = await import('./base-expert-agent');
    // Each reload gets a fresh AGENT_OUTPUT_SCHEMAS instance — we MUST
    // re-register the test schema on the post-reload registry, not the
    // outer-scope one, otherwise the agent sees no schema and skips Zod.
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } = await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: any) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter,
        );
      }
      protected buildSystemPrompt(): string { return 's'; }
      protected buildUserPrompt(): string { return 'u'; }
      protected parseResponse(content: string): Record<string, any> { return JSON.parse(content); }
      protected validateResponse(): ValidationResult { return { valid: true }; }
      protected generateMarkdownReport(): string { return '# m'; }
    }

    // missing required_field — Zod fails, but stage_3 is OFF so we just log
    const llm = makeStubLLM(JSON.stringify({ unrelated: 'value' }));
    const agent = new ReloadedStub(llm as any);

    const result = await agent.execute(makeContext());
    expect(result.result_data).toEqual({ unrelated: 'value' });
  });

  it('Stage 9c (RESILIENCE_V1_ZOD_STAGE_3=true): Zod failure throws LLMSchemaValidationError', async () => {
    process.env.RESILIENCE_V1_ZOD_STAGE_3 = 'true';
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } = await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } = await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: any) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter,
        );
      }
      protected buildSystemPrompt(): string { return 's'; }
      protected buildUserPrompt(): string { return 'u'; }
      protected parseResponse(content: string): Record<string, any> { return JSON.parse(content); }
      protected validateResponse(): ValidationResult { return { valid: true }; }
      protected generateMarkdownReport(): string { return '# m'; }
    }

    const llm = makeStubLLM(JSON.stringify({ unrelated: 'value' }));
    const agent = new ReloadedStub(llm as any);

    // Base agent retries up to MAX_PARSE_CORRECTION_ATTEMPTS+1 then throws
    // LLMOutputValidationError wrapping the per-attempt failures. The cause
    // is our LLMSchemaValidationError on each attempt.
    await expect(agent.execute(makeContext())).rejects.toThrow();
  });

  it('Stage 9c: schema-valid input still flows through', async () => {
    process.env.RESILIENCE_V1_ZOD_STAGE_3 = 'true';
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } = await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } = await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: any) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter,
        );
      }
      protected buildSystemPrompt(): string { return 's'; }
      protected buildUserPrompt(): string { return 'u'; }
      protected parseResponse(content: string): Record<string, any> { return JSON.parse(content); }
      protected validateResponse(): ValidationResult { return { valid: true }; }
      protected generateMarkdownReport(): string { return '# m'; }
    }

    const llm = makeStubLLM(JSON.stringify({ required_field: 'present' }));
    const agent = new ReloadedStub(llm as any);

    const result = await agent.execute(makeContext());
    expect(result.result_data).toEqual({ required_field: 'present' });
  });

  it('Stage 9b (RESILIENCE_V1_ZOD_STAGE_2=true): records disagreement when Zod and legacy disagree', async () => {
    process.env.RESILIENCE_V1_ZOD_STAGE_2 = 'true';
    delete process.env.RESILIENCE_V1_ZOD_STAGE_3;
    jest.resetModules();

    const { BaseExpertAgent: ReloadedBase } = await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } = await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;
    const { agentValidationMetrics: reloadedMetrics } = await import('../../validation/agent-validation-metrics');
    reloadedMetrics.resetForTest();

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: any) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter,
        );
      }
      protected buildSystemPrompt(): string { return 's'; }
      protected buildUserPrompt(): string { return 'u'; }
      protected parseResponse(content: string): Record<string, any> { return JSON.parse(content); }
      // legacy says VALID even though Zod will reject (missing required_field)
      protected validateResponse(): ValidationResult { return { valid: true }; }
      protected generateMarkdownReport(): string { return '# m'; }
    }

    const llm = makeStubLLM(JSON.stringify({ unrelated: 'value' }));
    const agent = new ReloadedStub(llm as any);
    await agent.execute(makeContext());

    const snapshot = reloadedMetrics.snapshot();
    const disagreementKeys = Object.keys(snapshot).filter((k) =>
      k.startsWith('zod_vs_validateResponse_disagreement_total'),
    );
    expect(disagreementKeys.length).toBeGreaterThan(0);
  });

  it('skipValidation=true bypasses Zod even with stage_3 ON', async () => {
    process.env.RESILIENCE_V1_ZOD_STAGE_3 = 'true';
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } = await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } = await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: any) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter,
        );
      }
      protected buildSystemPrompt(): string { return 's'; }
      protected buildUserPrompt(): string { return 'u'; }
      protected parseResponse(content: string): Record<string, any> { return JSON.parse(content); }
      protected validateResponse(): ValidationResult { return { valid: true }; }
      protected generateMarkdownReport(): string { return '# m'; }
    }

    const llm = makeStubLLM(JSON.stringify({ unrelated: 'value' }));
    const agent = new ReloadedStub(llm as any);
    const result = await agent.execute(makeContext(), { skipValidation: true });
    expect(result.result_data).toEqual({ unrelated: 'value' });
  });
});

describe('LLMSchemaValidationError', () => {
  it('is a subclass of LLMOutputValidationError and is retryable', () => {
    const err = new LLMSchemaValidationError('msg', 'issue', 'agent_x');
    expect(err).toBeInstanceOf(LLMOutputValidationError);
    expect(err.retryable).toBe(true);
    expect(err.agentId).toBe('agent_x');
    expect(err.issues).toBe('issue');
  });
});
