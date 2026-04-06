import { ConfigService } from '@nestjs/config';
import { RetrievalOrchestrationService } from './retrieval-orchestration.service';
import { SourceNormalizerService } from './source-normalizer.service';
import { RetrievalEvidenceUnavailableError } from './retrieval.errors';
import type { RetrievalAdapter, ContentFetcher, RetrievalTaskInput } from './retrieval.types';

const taskInput: RetrievalTaskInput = {
  task_id: 'ST-001',
  task_name: 'Market Intelligence',
  assigned_agent: 'market_intelligence_agent',
  research_project_id: 'project-1',
  research_project: {
    title: 'B2B workflow automation',
    description: 'Workflow platform for finance teams',
    industry: 'SaaS',
    targetLocations: ['US'],
    constraints: ['SMB buyers'],
  },
};

describe('RetrievalOrchestrationService', () => {
  function makeService(adapterOverrides: Partial<RetrievalAdapter> = {}) {
    const adapter: RetrievalAdapter = {
      providerName: 'fixture_search',
      isConfigured: jest.fn(() => true),
      search: jest.fn().mockResolvedValue([
        {
          title: 'Finance workflow market',
          url: 'https://example.com/finance-workflow',
          snippet: 'Market evidence',
        },
      ]),
      ...adapterOverrides,
    };
    const fetcher: ContentFetcher = {
      fetch: jest.fn().mockResolvedValue({
        extractedText: 'Fetched source text',
        contentHash: 'fetched-hash',
      }),
    };
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'RETRIEVAL_MAX_SOURCES') return '3';
        return undefined;
      }),
    } as unknown as ConfigService;

    return {
      adapter,
      fetcher,
      service: new RetrievalOrchestrationService(
        new SourceNormalizerService(),
        adapter as any,
        fetcher as any,
        config,
      ),
    };
  }

  it('retrieves and normalizes evidence for an expert task', async () => {
    const { adapter, service } = makeService();

    const result = await service.retrieveForExpertTask(taskInput);

    expect(adapter.search).toHaveBeenCalledWith(
      expect.stringContaining('B2B workflow automation'),
      { limit: 3 },
    );
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      title: 'Finance workflow market',
      publisher: 'example.com',
      snippet: 'Market evidence',
    });
    expect(result.metadata).toMatchObject({
      provider: 'fixture_search',
      retrieval_policy_version: 'retrieval-v1',
      degraded: false,
    });
  });

  it('fails retryably when retrieval provider is not configured', async () => {
    const { service } = makeService({ isConfigured: jest.fn(() => false) });

    await expect(service.retrieveForExpertTask(taskInput)).rejects.toBeInstanceOf(
      RetrievalEvidenceUnavailableError,
    );
  });

  it('fails retryably when provider returns no sources', async () => {
    const { service } = makeService({ search: jest.fn().mockResolvedValue([]) });

    await expect(service.retrieveForExpertTask(taskInput)).rejects.toMatchObject({
      failureCode: 'RETRIEVAL_NO_SOURCES',
      retryable: true,
    });
  });
});
