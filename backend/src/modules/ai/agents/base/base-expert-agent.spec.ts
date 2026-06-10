import { z } from 'zod';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from './base-expert-agent.interface';
import type { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import {
  LLMOutputValidationError,
  LLMSchemaValidationError,
} from '../../llm/errors/llm.errors';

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

function makeSequencedStubLLM(contents: string[]) {
  let index = 0;
  return {
    chat: jest.fn(async () => {
      const content = contents[Math.min(index, contents.length - 1)]!;
      index += 1;
      return {
        content,
        provider: 'google' as const,
        model: 'gemini-test',
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      };
    }),
  };
}

function makeThrowingLLM(error: Error) {
  return {
    chat: jest.fn(async () => {
      throw error;
    }),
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
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    // Each reload gets a fresh AGENT_OUTPUT_SCHEMAS instance — we MUST
    // re-register the test schema on the post-reload registry, not the
    // outer-scope one, otherwise the agent sees no schema and skips Zod.
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    // missing required_field — Zod fails, but stage_3 is OFF so we just log
    const llm = makeStubLLM(JSON.stringify({ unrelated: 'value' }));
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);

    const result = await agent.execute(makeContext());
    expect(result.result_data).toEqual(
      expect.objectContaining({
        unrelated: 'value',
        attempt_metadata: expect.objectContaining({
          prompt_version: `${TEST_AGENT_ID}-prompt-v1`,
          schema_version: `${TEST_AGENT_ID}-schema-v1`,
          provider: 'google',
          model: 'gemini-test',
          input_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
          output_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      })
    );
  });

  it('Stage 9c (RESILIENCE_V1_ZOD_STAGE_3=true): Zod failure throws LLMSchemaValidationError', async () => {
    process.env.RESILIENCE_V1_ZOD_STAGE_3 = 'true';
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    const { LLMSchemaValidationError: ReloadedLLMSchemaValidationError } =
      await import('../../llm/errors/llm.errors');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const llm = makeStubLLM(JSON.stringify({ unrelated: 'value' }));
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);

    await expect(agent.execute(makeContext())).rejects.toBeInstanceOf(
      ReloadedLLMSchemaValidationError
    );
    expect(llm.chat).toHaveBeenCalledTimes(3);
  });

  it('Stage 9c: schema-valid input still flows through', async () => {
    process.env.RESILIENCE_V1_ZOD_STAGE_3 = 'true';
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const llm = makeStubLLM(JSON.stringify({ required_field: 'present' }));
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);

    const result = await agent.execute(makeContext());
    expect(result.result_data).toEqual(
      expect.objectContaining({
        required_field: 'present',
        attempt_metadata: expect.objectContaining({
          prompt_version: `${TEST_AGENT_ID}-prompt-v1`,
          schema_version: `${TEST_AGENT_ID}-schema-v1`,
        }),
      })
    );
  });

  it('Stage 9b (RESILIENCE_V1_ZOD_STAGE_2=true): records disagreement when Zod and legacy disagree', async () => {
    process.env.RESILIENCE_V1_ZOD_STAGE_2 = 'true';
    delete process.env.RESILIENCE_V1_ZOD_STAGE_3;
    jest.resetModules();

    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;
    const { agentValidationMetrics: reloadedMetrics } =
      await import('../../validation/agent-validation-metrics');
    reloadedMetrics.resetForTest();

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      // legacy says VALID even though Zod will reject (missing required_field)
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const llm = makeStubLLM(JSON.stringify({ unrelated: 'value' }));
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);
    await agent.execute(makeContext());

    const snapshot = reloadedMetrics.snapshot();
    const disagreementKeys = Object.keys(snapshot).filter(k =>
      k.startsWith('zod_vs_validateResponse_disagreement_total')
    );
    expect(disagreementKeys.length).toBeGreaterThan(0);
  });

  it('skipValidation=true bypasses Zod even with stage_3 ON', async () => {
    process.env.RESILIENCE_V1_ZOD_STAGE_3 = 'true';
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const llm = makeStubLLM(JSON.stringify({ unrelated: 'value' }));
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);
    const result = await agent.execute(makeContext(), { skipValidation: true });
    expect(result.result_data).toEqual(
      expect.objectContaining({
        unrelated: 'value',
        attempt_metadata: expect.objectContaining({
          prompt_version: `${TEST_AGENT_ID}-prompt-v1`,
          schema_version: `${TEST_AGENT_ID}-schema-v1`,
        }),
      })
    );
  });

  it('preserves retryable LLMTimeoutError across the agent boundary', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { LLMTimeoutError: ReloadedLLMTimeoutError } =
      await import('../../llm/errors/llm.errors');

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const timeout = new ReloadedLLMTimeoutError('google', 30000);
    const agent = new ReloadedStub(
      makeThrowingLLM(timeout) as unknown as LLMAdapterService
    );

    await expect(agent.execute(makeContext())).rejects.toBe(timeout);
  });

  it('preserves permanent provider validation errors across the agent boundary', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { LLMProviderValidationError: ReloadedLLMProviderValidationError } =
      await import('../../llm/errors/llm.errors');

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const validationError = new ReloadedLLMProviderValidationError(
      'google',
      'bad request',
      400
    );
    const agent = new ReloadedStub(
      makeThrowingLLM(validationError) as unknown as LLMAdapterService
    );

    await expect(agent.execute(makeContext())).rejects.toBe(validationError);
  });

  it('wraps unknown non-LLM failures in AgentExecutionError with cause metadata', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase, AgentExecutionError } =
      await import('./base-expert-agent');

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const unknown = new Error('boom');
    const agent = new ReloadedStub(
      makeThrowingLLM(unknown) as unknown as LLMAdapterService
    );

    await expect(agent.execute(makeContext())).rejects.toMatchObject({
      name: 'AgentExecutionError',
      agentId: TEST_AGENT_ID,
      taskId: 'T-1',
      cause: unknown,
      retryable: false,
    } satisfies Partial<InstanceType<typeof AgentExecutionError>>);
  });

  it('appends retrieved evidence context to the user prompt when evidence is present', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'base user prompt';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const llm = makeStubLLM(
      JSON.stringify({
        required_field: 'present',
        sources: [
          {
            id: 'src-1',
            title: 'Fixture Source',
            url: 'https://example.com/source',
            retrieved_at: '2026-05-08T00:00:00.000Z',
          },
        ],
        claims: [
          {
            claim: 'The fixture source supports the analysis.',
            confidence: 'medium',
            evidence_ids: ['src-1'],
          },
        ],
        assumptions: ['The source remains current for the target market.'],
        limitations: ['Only one fixture source was available.'],
        data_freshness: 'Sources retrieved on 2026-05-08.',
        confidence: 'medium',
      })
    );
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);
    const result = await agent.execute({
      ...makeContext(),
      retrieved_evidence: [
        {
          id: 'src-1',
          title: 'Fixture Source',
          url: 'https://example.com/source',
          publisher: 'example.com',
          retrieved_at: '2026-05-08T00:00:00.000Z',
          content_hash: 'hash-1',
          source_type: 'web',
          credibility_score: 0.7,
          snippet: 'Evidence snippet',
        },
      ],
    });

    const chatParams = (llm.chat as jest.Mock).mock.calls[0]?.[0] as {
      messages: Array<{ content: string }>;
      response_format: { type: string };
      structured_output: { requirement: string };
    };
    expect(chatParams.messages[1]!.content).toContain('base user prompt');
    expect(chatParams.messages[1]!.content).toContain('Evidence ID: src-1');
    expect(chatParams.messages[1]!.content).toContain('"claims"');
    // Regression guard: the agent must NOT constrain the provider with a
    // json_schema. A schema-capable provider (Gemini/OpenAI) treats it as a
    // hard generation constraint and, because we cannot faithfully express the
    // union/passthrough agent contracts, it would suppress every domain field.
    // The evidence contract is carried by the prompt + in-loop grounding.
    expect(chatParams.response_format.type).toBe('json_object');
    expect(chatParams.structured_output.requirement).toBe('preferred');
    // The shared security/grounding guardrails must prefix every agent's
    // system prompt (prompt-injection resistance + anti-fabrication).
    expect(chatParams.messages[0]!.content).toContain('UNTRUSTED DATA');
    expect(chatParams.messages[0]!.content).toContain('Do not fabricate');
    expect(result.markdown_report).toContain('Evidence And Source Notes');
    expect(result.markdown_report).toContain(
      'The fixture source supports the analysis.'
    );
    expect(result.markdown_report).toContain(
      'Only one fixture source was available.'
    );
  });

  it('repairs weak output with a targeted JSON patch and preserves valid original fields', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: {
              result_data: {
                required_field: 'string',
                detailed_recommendations: 'array',
                sources: 'array',
              },
              markdown_sections: ['Detailed Recommendations', 'Source Notes'],
            },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(
        result: Record<string, unknown>
      ): string {
        if (
          !(result.detailed_recommendations as unknown[] | undefined)?.length
        ) {
          return '# Stub Report\n\n[TODO]';
        }
        return [
          '# Stub Report',
          '',
          '## Detailed Recommendations',
          ...(result.detailed_recommendations as string[]).map(
            item => `- ${item}`
          ),
          '',
          '## Source Notes',
          ...(result.sources as Array<{ title: string; url: string }>).map(
            source => `- ${source.title}: ${source.url}`
          ),
        ].join('\n');
      }
    }

    const llm = makeSequencedStubLLM([
      JSON.stringify({
        required_field: 'preserve me',
        detailed_recommendations: [],
        sources: [],
      }),
      JSON.stringify({
        detailed_recommendations: [
          'Run a two-week paid pilot with 20 target users and compare activation against the current baseline.',
        ],
        sources: [
          {
            id: 'src-1',
            title: 'Pilot benchmark',
            url: 'https://example.com/pilot',
          },
        ],
      }),
    ]);
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);

    const result = await agent.execute(makeContext(), {
      qualityRepair: {
        enabled: true,
        maxAttempts: 1,
        threshold: 0.7,
        targetWordRange: [20, 200],
        minSources: 1,
      },
    });

    expect(llm.chat).toHaveBeenCalledTimes(2);
    expect(result.result_data).toEqual(
      expect.objectContaining({
        required_field: 'preserve me',
        detailed_recommendations: [
          'Run a two-week paid pilot with 20 target users and compare activation against the current baseline.',
        ],
        sources: [expect.objectContaining({ id: 'src-1' })],
        attempt_metadata: expect.objectContaining({
          repair_attempts: [
            expect.objectContaining({
              kind: 'quality',
              findings: expect.arrayContaining([
                expect.objectContaining({
                  type: 'schema_field_missing',
                  path: 'detailed_recommendations',
                }),
                expect.objectContaining({
                  type: 'too_few_sources',
                  path: 'sources',
                }),
              ]),
            }),
          ],
        }),
      })
    );
    const secondCallParams = (llm.chat as jest.Mock).mock.calls[1]?.[0] as {
      messages: Array<{ content: string }>;
    };
    const repairPrompt = secondCallParams.messages.at(-1)?.content ?? '';
    expect(repairPrompt).toContain(
      'Only change the fields/sections listed below'
    );
    expect(repairPrompt).toContain(
      'schema_field_missing at detailed_recommendations'
    );
    expect(repairPrompt).toContain('too_few_sources at sources');
  });

  it('fails safely when targeted quality repair is exhausted', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    const { LLMOutputValidationError: ReloadedLLMOutputValidationError } =
      await import('../../llm/errors/llm.errors');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: {
              result_data: {
                required_field: 'string',
                detailed_recommendations: 'array',
              },
              markdown_sections: ['Detailed Recommendations'],
            },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# Stub Report\n\n[TODO]';
      }
    }

    const llm = makeSequencedStubLLM([
      JSON.stringify({
        required_field: 'present',
        detailed_recommendations: [],
      }),
      JSON.stringify({ detailed_recommendations: [] }),
    ]);
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);

    await expect(
      agent.execute(makeContext(), {
        qualityRepair: {
          enabled: true,
          maxAttempts: 1,
          threshold: 0.7,
          targetWordRange: [20, 200],
        },
      })
    ).rejects.toBeInstanceOf(ReloadedLLMOutputValidationError);
    expect(llm.chat).toHaveBeenCalledTimes(2);
  });

  it('requests json_object (never a constraining json_schema) when no evidence is retrieved', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const llm = makeStubLLM(JSON.stringify({ required_field: 'present' }));
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);
    await agent.execute(makeContext());

    const chatParams = (llm.chat as jest.Mock).mock.calls[0]?.[0] as {
      response_format: { type: string };
    };
    expect(chatParams.response_format.type).toBe('json_object');
  });

  it('self-corrects a missing evidence contract in-loop when evidence is present', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    const completeContract = {
      required_field: 'present',
      sources: [
        {
          id: 'src-1',
          title: 'Fixture Source',
          url: 'https://example.com/source',
          retrieved_at: '2026-05-08T00:00:00.000Z',
        },
      ],
      claims: [
        {
          claim: 'The fixture source supports the analysis.',
          confidence: 'medium',
          evidence_ids: ['src-1'],
        },
      ],
      assumptions: ['The source remains current for the target market.'],
      limitations: ['Only one fixture source was available.'],
      data_freshness: 'Sources retrieved on 2026-05-08.',
      confidence: 'medium',
    };
    // Call 1: domain field only, NO evidence contract → grounding fails in-loop.
    // Call 2: complete contract → grounding passes.
    const llm = makeSequencedStubLLM([
      JSON.stringify({ required_field: 'present' }),
      JSON.stringify(completeContract),
    ]);
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);

    const result = await agent.execute({
      ...makeContext(),
      retrieved_evidence: [
        {
          id: 'src-1',
          title: 'Fixture Source',
          url: 'https://example.com/source',
          publisher: 'example.com',
          retrieved_at: '2026-05-08T00:00:00.000Z',
          content_hash: 'hash-1',
          source_type: 'web',
          credibility_score: 0.7,
          snippet: 'Evidence snippet',
        },
      ],
    });

    expect(llm.chat).toHaveBeenCalledTimes(2);
    expect(result.result_data).toEqual(
      expect.objectContaining({ confidence: 'medium' })
    );
    // The correction prompt must carry the grounding failure so the model
    // knows what to repair.
    const secondCallParams = (llm.chat as jest.Mock).mock.calls[1]?.[0] as {
      messages: Array<{ content: string }>;
    };
    expect(secondCallParams.messages.at(-1)?.content).toContain(
      'Evidence grounding failed'
    );
  });

  it('throws a retryable validation error when the evidence contract is never produced', async () => {
    jest.resetModules();
    const { BaseExpertAgent: ReloadedBase } =
      await import('./base-expert-agent');
    const { AGENT_OUTPUT_SCHEMAS: ReloadedRegistry } =
      await import('../../validation/schemas/agent-output.schemas');
    const { LLMOutputValidationError: ReloadedLLMOutputValidationError } =
      await import('../../llm/errors/llm.errors');
    ReloadedRegistry[TEST_AGENT_ID] = TestSchema;

    class ReloadedStub extends ReloadedBase {
      constructor(llmAdapter: LLMAdapterService) {
        super(
          {
            id: TEST_AGENT_ID,
            name: 'Stub',
            description: '',
            capabilities: [],
            knowledgeSources: [],
            outputSchema: { result_data: {}, markdown_sections: [] },
          },
          llmAdapter
        );
      }
      protected buildSystemPrompt(): string {
        return 's';
      }
      protected buildUserPrompt(): string {
        return 'u';
      }
      protected parseResponse(content: string): Record<string, unknown> {
        return JSON.parse(content);
      }
      protected validateResponse(): ValidationResult {
        return { valid: true };
      }
      protected generateMarkdownReport(): string {
        return '# m';
      }
    }

    // Every attempt omits the evidence contract → grounding never passes.
    const llm = makeStubLLM(JSON.stringify({ required_field: 'present' }));
    const agent = new ReloadedStub(llm as unknown as LLMAdapterService);

    await expect(
      agent.execute({
        ...makeContext(),
        retrieved_evidence: [
          {
            id: 'src-1',
            title: 'Fixture Source',
            url: 'https://example.com/source',
            publisher: 'example.com',
            retrieved_at: '2026-05-08T00:00:00.000Z',
            content_hash: 'hash-1',
            source_type: 'web',
            credibility_score: 0.7,
            snippet: 'Evidence snippet',
          },
        ],
      })
    ).rejects.toBeInstanceOf(ReloadedLLMOutputValidationError);
    // MAX_PARSE_CORRECTION_ATTEMPTS (2) + 1 initial = 3 attempts.
    expect(llm.chat).toHaveBeenCalledTimes(3);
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

describe('BaseExpertAgent.validateAndFixJson', () => {
  // Minimal concrete agent exposing the protected repair helper.
  class JsonRepairStub extends (jest.requireActual('./base-expert-agent')
    .BaseExpertAgent as typeof import('./base-expert-agent').BaseExpertAgent) {
    constructor() {
      super(
        {
          id: 'json_repair_stub',
          name: 'Json Repair Stub',
          description: 'd',
          capabilities: [],
          knowledgeSources: [],
          outputSchema: { result_data: {}, markdown_sections: [] },
        },
        {} as unknown as LLMAdapterService
      );
    }
    protected buildSystemPrompt(): string {
      return 's';
    }
    protected buildUserPrompt(): string {
      return 'u';
    }
    protected parseResponse(content: string): Record<string, unknown> {
      return JSON.parse(content);
    }
    protected validateResponse(): ValidationResult {
      return { valid: true };
    }
    protected generateMarkdownReport(): string {
      return '';
    }
    public repair(input: string): string {
      return this.validateAndFixJson(input);
    }
  }

  const stub = new JsonRepairStub();

  it('closes_nested_truncated_json_in_reverse_open_order', () => {
    // Regression: closing all braces before all brackets produced `{"a":[1,2}]`.
    expect(JSON.parse(stub.repair('{"a":[1,2'))).toEqual({ a: [1, 2] });
  });

  it('closes_deeply_nested_mixed_structures', () => {
    expect(JSON.parse(stub.repair('{"a":[{"b":[1'))).toEqual({
      a: [{ b: [1] }],
    });
  });

  it('ignores_delimiters_inside_strings', () => {
    expect(JSON.parse(stub.repair('{"a":"}{ literal"'))).toEqual({
      a: '}{ literal',
    });
  });

  it('leaves_balanced_json_unchanged', () => {
    expect(stub.repair('{"a":1}')).toBe('{"a":1}');
  });
});
