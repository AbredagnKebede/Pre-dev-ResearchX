import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { BraveSearchAdapter } from './brave-search.adapter';

describe('BraveSearchAdapter', () => {
  it('compiles in a Nest module when no HTTP client override is registered', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        BraveSearchAdapter,
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    expect(moduleRef.get(BraveSearchAdapter)).toBeInstanceOf(BraveSearchAdapter);
    await moduleRef.close();
  });

  it('uses a setter-wired HTTP client without adding a Nest constructor dependency', async () => {
    const httpClient = { get: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        BraveSearchAdapter,
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    const adapter = moduleRef.get(BraveSearchAdapter);
    adapter.setHttpClient(httpClient as any);
    await adapter.search('market size');

    expect(httpClient.get).not.toHaveBeenCalled();
    await moduleRef.close();
  });

  it('reports unconfigured state without an API key', () => {
    const adapter = new BraveSearchAdapter({ get: jest.fn() } as unknown as ConfigService);

    expect(adapter.isConfigured()).toBe(false);
  });

  it('maps Brave web results into normalized search-result inputs', async () => {
    const httpClient = {
      get: jest.fn().mockResolvedValue({
        data: {
          web: {
            results: [
              {
                title: 'Market report',
                url: 'https://example.com/report',
                description: 'Snippet',
                profile: { name: 'Example Publisher' },
              },
              { title: '', url: 'https://example.com/invalid' },
            ],
          },
        },
      }),
    };
    const config = {
      get: jest.fn((key: string) =>
        key === 'BRAVE_SEARCH_API_KEY' ? 'test-key' : undefined,
      ),
    } as unknown as ConfigService;
    const adapter = new BraveSearchAdapter(config);
    adapter.setHttpClient(httpClient as any);

    const results = await adapter.search('market size', { limit: 3 });

    expect(httpClient.get).toHaveBeenCalledWith(
      'https://api.search.brave.com/res/v1/web/search',
      expect.objectContaining({
        params: expect.objectContaining({ q: 'market size', count: 3 }),
        headers: expect.objectContaining({ 'X-Subscription-Token': 'test-key' }),
      }),
    );
    expect(results).toEqual([
      {
        title: 'Market report',
        url: 'https://example.com/report',
        snippet: 'Snippet',
        publisher: 'Example Publisher',
        sourceType: 'web',
      },
    ]);
  });

  it('returns no results instead of calling the provider when unconfigured', async () => {
    const httpClient = { get: jest.fn() };
    const adapter = new BraveSearchAdapter({ get: jest.fn() } as unknown as ConfigService);
    adapter.setHttpClient(httpClient as any);

    await expect(adapter.search('market size')).resolves.toEqual([]);
    expect(httpClient.get).not.toHaveBeenCalled();
  });
});
