import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AxiosError, type AxiosInstance } from 'axios';
import { BraveSearchAdapter } from './brave-search.adapter';
import { RetrievalTransientError } from '../retrieval.errors';

function makeAdapter(
  config: Record<string, string | undefined>,
  httpClient: { get: jest.Mock }
) {
  const configService = {
    get: jest.fn((key: string) => config[key]),
  } as unknown as ConfigService;
  const adapter = new BraveSearchAdapter(configService);
  adapter.setHttpClient(httpClient as unknown as AxiosInstance);
  return adapter;
}

describe('BraveSearchAdapter', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('compiles in a Nest module when no HTTP client override is registered', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        BraveSearchAdapter,
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    expect(moduleRef.get(BraveSearchAdapter)).toBeInstanceOf(
      BraveSearchAdapter
    );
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
    adapter.setHttpClient(httpClient as unknown as AxiosInstance);
    await adapter.search('market size');

    expect(httpClient.get).not.toHaveBeenCalled();
    await moduleRef.close();
  });

  it('reports unconfigured state without an API key', () => {
    const adapter = new BraveSearchAdapter({
      get: jest.fn(),
    } as unknown as ConfigService);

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
    const adapter = makeAdapter(
      { BRAVE_SEARCH_API_KEY: 'test-key' },
      httpClient
    );

    const results = await adapter.search('market size', { limit: 3 });

    expect(httpClient.get).toHaveBeenCalledWith(
      'https://api.search.brave.com/res/v1/web/search',
      expect.objectContaining({
        params: expect.objectContaining({ q: 'market size', count: 3 }),
        headers: expect.objectContaining({
          'X-Subscription-Token': 'test-key',
        }),
      })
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
    const adapter = new BraveSearchAdapter({
      get: jest.fn(),
    } as unknown as ConfigService);
    adapter.setHttpClient(httpClient as unknown as AxiosInstance);

    await expect(adapter.search('market size')).resolves.toEqual([]);
    expect(httpClient.get).not.toHaveBeenCalled();
  });

  it('throws RetrievalTransientError after exhausting timeout retries', async () => {
    const timeoutError = new AxiosError(
      'timeout of 8000ms exceeded',
      'ECONNABORTED'
    );

    const httpClient = { get: jest.fn().mockRejectedValue(timeoutError) };
    const adapter = makeAdapter(
      {
        BRAVE_SEARCH_API_KEY: 'test-key',
        RETRIEVAL_SEARCH_MAX_RETRIES: '0',
      },
      httpClient
    );

    await expect(adapter.search('query')).rejects.toMatchObject({
      name: 'RetrievalTransientError',
      retryable: true,
      failureCode: 'RETRIEVAL_SEARCH_TRANSIENT',
    });
    expect(httpClient.get).toHaveBeenCalledTimes(1);
  });

  it('wraps 503 responses as RetrievalTransientError', async () => {
    const serviceError = new AxiosError(
      'Service Unavailable',
      undefined,
      undefined,
      undefined,
      { status: 503 } as AxiosError['response']
    );

    const httpClient = { get: jest.fn().mockRejectedValue(serviceError) };
    const adapter = makeAdapter(
      { BRAVE_SEARCH_API_KEY: 'test-key', RETRIEVAL_SEARCH_MAX_RETRIES: '0' },
      httpClient
    );

    await expect(adapter.search('query')).rejects.toBeInstanceOf(
      RetrievalTransientError
    );
  });

  it('retries transient failures and returns results on a later attempt', async () => {
    jest.useFakeTimers();
    const timeoutError = new AxiosError('timeout', 'ECONNABORTED');

    const httpClient = {
      get: jest
        .fn()
        .mockRejectedValueOnce(timeoutError)
        .mockResolvedValueOnce({
          data: {
            web: {
              results: [
                {
                  title: 'Recovered',
                  url: 'https://example.com/recovered',
                  description: 'ok',
                },
              ],
            },
          },
        }),
    };
    const adapter = makeAdapter(
      {
        BRAVE_SEARCH_API_KEY: 'test-key',
        RETRIEVAL_SEARCH_MAX_RETRIES: '1',
      },
      httpClient
    );

    const promise = adapter.search('query');
    await jest.advanceTimersByTimeAsync(250);
    const results = await promise;

    expect(httpClient.get).toHaveBeenCalledTimes(2);
    expect(results[0]?.title).toBe('Recovered');
  });

  it('rethrows non-transient 400 errors unchanged', async () => {
    const badRequest = new AxiosError(
      'Bad Request',
      undefined,
      undefined,
      undefined,
      { status: 400 } as AxiosError['response']
    );

    const httpClient = { get: jest.fn().mockRejectedValue(badRequest) };
    const adapter = makeAdapter(
      { BRAVE_SEARCH_API_KEY: 'test-key' },
      httpClient
    );

    await expect(adapter.search('query')).rejects.toBe(badRequest);
  });

  it('wraps 429 rate-limit responses as RetrievalTransientError', async () => {
    const rateLimited = new AxiosError(
      'Too Many Requests',
      undefined,
      undefined,
      undefined,
      { status: 429 } as AxiosError['response']
    );

    const httpClient = { get: jest.fn().mockRejectedValue(rateLimited) };
    const adapter = makeAdapter(
      { BRAVE_SEARCH_API_KEY: 'test-key', RETRIEVAL_SEARCH_MAX_RETRIES: '0' },
      httpClient
    );

    await expect(adapter.search('query')).rejects.toBeInstanceOf(
      RetrievalTransientError
    );
  });

  it('rethrows non-axios errors without wrapping', async () => {
    const plain = new Error('unexpected parser failure');
    const httpClient = { get: jest.fn().mockRejectedValue(plain) };
    const adapter = makeAdapter(
      { BRAVE_SEARCH_API_KEY: 'test-key' },
      httpClient
    );

    await expect(adapter.search('query')).rejects.toBe(plain);
  });

  it('reads RETRIEVAL_SEARCH_TIMEOUT_MS from config for the axios client', async () => {
    const httpClient = {
      get: jest.fn().mockResolvedValue({ data: { web: { results: [] } } }),
    };
    const adapter = makeAdapter(
      {
        BRAVE_SEARCH_API_KEY: 'test-key',
        RETRIEVAL_SEARCH_TIMEOUT_MS: '15000',
      },
      httpClient
    );

    await adapter.search('query');

    expect(httpClient.get).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ timeout: 15000 })
    );
  });
});
