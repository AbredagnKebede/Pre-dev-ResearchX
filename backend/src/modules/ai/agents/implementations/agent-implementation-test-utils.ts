import type { AgentResult, TaskContext } from '../agent.interface';
import type { LLMAdapterService } from '../../llm/services/llm-adapter.service';

type AgentConstructor = new (llmAdapter: LLMAdapterService) => {
  execute(context: TaskContext): Promise<AgentResult>;
};

export const evidenceContractFixture = {
  sources: [
    {
      id: 'src-1',
      title: 'Fixture source',
      url: 'https://example.com/source',
      publisher: 'example.com',
      retrieved_at: '2026-05-08T00:00:00.000Z',
    },
  ],
  claims: [
    {
      claim: 'The recommendation is supported by the fixture source.',
      confidence: 'medium',
      evidence_ids: ['src-1'],
    },
  ],
  assumptions: ['The public-source signal remains relevant during planning.'],
  limitations: ['The fixture covers only one public source.'],
  data_freshness: 'Sources retrieved in May 2026.',
  confidence: 'medium',
};

export const baseContext: TaskContext = {
  task_id: 'task-1',
  task_name: 'Implementation contract test',
  assigned_agent: 'test_agent',
  research_project_id: 'project-1',
  research_project: {
    title: 'Evidence-backed startup',
    description: 'A test project for agent contract hardening',
    industry: 'SaaS',
    targetLocations: ['US'],
    constraints: ['Use public evidence only'],
    budgetRange: '$100k-$250k',
    timelineGoal: '6 months',
  },
};

function makeLLMResponse(output: Record<string, unknown>) {
  return {
    content: JSON.stringify(output),
    provider: 'google' as const,
    model: 'gemini-test',
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
}

export async function expectAgentAcceptsValidOutput(
  Agent: AgentConstructor,
  output: Record<string, unknown>,
  expectedMarkdown: string
): Promise<void> {
  const llmAdapter = {
    chat: jest.fn(async () =>
      makeLLMResponse({
        ...output,
        ...evidenceContractFixture,
      })
    ),
  };
  const agent = new Agent(llmAdapter as unknown as LLMAdapterService);

  const result = await agent.execute(baseContext);

  expect(result.result_data).toEqual(
    expect.objectContaining({
      ...evidenceContractFixture,
      attempt_metadata: expect.objectContaining({
        provider: 'google',
        model: 'gemini-test',
      }),
    })
  );
  expect(result.markdown_report).toContain(expectedMarkdown);
  expect(result.markdown_report).toContain('Evidence And Source Notes');
  expect(result.markdown_report).toContain(
    'The recommendation is supported by the fixture source.'
  );
}

export async function expectAgentRejectsPlaceholderOutput(
  Agent: AgentConstructor,
  output: Record<string, unknown>
): Promise<void> {
  const llmAdapter = {
    chat: jest.fn(async () => makeLLMResponse(output)),
  };
  const agent = new Agent(llmAdapter as unknown as LLMAdapterService);

  await expect(agent.execute(baseContext)).rejects.toThrow(
    /placeholder|validation|failed/i
  );
  expect(llmAdapter.chat).toHaveBeenCalledTimes(3);
}
