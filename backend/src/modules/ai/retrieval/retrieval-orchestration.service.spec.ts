import { ConfigService } from '@nestjs/config';
import { RetrievalOrchestrationService } from './retrieval-orchestration.service';
import { SourceNormalizerService } from './source-normalizer.service';
import {
  RetrievalEvidenceUnavailableError,
  RetrievalTransientError,
} from './retrieval.errors';
import type { BraveSearchAdapter } from './adapters/brave-search.adapter';
import type { WebContentFetcherAdapter } from './adapters/web-content-fetcher.adapter';
import type {
  RetrievalAdapter,
  ContentFetcher,
  RetrievalTaskInput,
} from './retrieval.types';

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
  function makeService(
    adapterOverrides: Partial<RetrievalAdapter> = {},
    configOverrides: Record<string, string | undefined> = {},
    fetcherOverrides: Partial<ContentFetcher> = {}
  ) {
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
      ...fetcherOverrides,
    };
    const config = {
      get: jest.fn((key: string) => {
        if (key in configOverrides) return configOverrides[key];
        if (key === 'RETRIEVAL_MAX_SOURCES') return '3';
        return undefined;
      }),
    } as unknown as ConfigService;

    return {
      adapter,
      fetcher,
      service: new RetrievalOrchestrationService(
        new SourceNormalizerService(),
        adapter as unknown as BraveSearchAdapter,
        fetcher as unknown as WebContentFetcherAdapter,
        config
      ),
    };
  }

  it('retrieves and normalizes evidence for an expert task', async () => {
    const { adapter, service } = makeService();

    const result = await service.retrieveForExpertTask(taskInput);

    expect(adapter.search).toHaveBeenCalledWith(
      expect.stringContaining('B2B workflow automation'),
      { limit: 3 }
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

    await expect(
      service.retrieveForExpertTask(taskInput)
    ).rejects.toBeInstanceOf(RetrievalEvidenceUnavailableError);
  });

  it('fails retryably when provider returns no sources', async () => {
    const { service } = makeService({
      search: jest.fn().mockResolvedValue([]),
    });

    await expect(
      service.retrieveForExpertTask(taskInput)
    ).rejects.toMatchObject({
      failureCode: 'RETRIEVAL_NO_SOURCES',
      retryable: true,
    });
  });

  it('rethrows RetrievalTransientError from the search adapter unchanged', async () => {
    const transient = new RetrievalTransientError(
      'Brave timeout',
      'RETRIEVAL_SEARCH_TRANSIENT'
    );
    const { service } = makeService({
      search: jest.fn().mockRejectedValue(transient),
    });

    await expect(service.retrieveForExpertTask(taskInput)).rejects.toBe(
      transient
    );
  });

  it('fetches page content when RETRIEVAL_FETCH_PAGES is enabled', async () => {
    const { service, fetcher } = makeService(
      {},
      { RETRIEVAL_FETCH_PAGES: 'true' }
    );

    const result = await service.retrieveForExpertTask(taskInput);

    expect(fetcher.fetch).toHaveBeenCalledWith(
      'https://example.com/finance-workflow'
    );
    expect(result.sources[0]).toMatchObject({
      extracted_text: 'Fetched source text',
      content_hash: 'fetched-hash',
    });
  });

  it('falls back to snippet-only normalization when page fetch fails', async () => {
    const { service } = makeService(
      {},
      { RETRIEVAL_FETCH_PAGES: 'true' },
      { fetch: jest.fn().mockRejectedValue(new Error('blocked')) }
    );

    const result = await service.retrieveForExpertTask(taskInput);

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]!.extracted_text).toBeUndefined();
    expect(result.sources[0]).toMatchObject({ snippet: 'Market evidence' });
  });

  it('does not throw when a search result has a malformed URL', async () => {
    const { service } = makeService({
      search: jest.fn().mockResolvedValue([
        {
          title: 'Broken source',
          url: 'not a url',
          snippet: 'still usable text',
        },
      ]),
    });

    const result = await service.retrieveForExpertTask(taskInput);

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      url: 'not a url',
      source_type: 'web',
    });
  });
});
