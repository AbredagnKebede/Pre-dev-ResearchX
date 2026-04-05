import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { WebContentFetcherAdapter } from './web-content-fetcher.adapter';

describe('WebContentFetcherAdapter', () => {
  it('compiles in a Nest module when no HTTP client override is registered', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        WebContentFetcherAdapter,
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    expect(moduleRef.get(WebContentFetcherAdapter)).toBeInstanceOf(WebContentFetcherAdapter);
    await moduleRef.close();
  });

  it('uses a setter-wired HTTP client without adding a Nest constructor dependency', async () => {
    const httpClient = {
      get: jest.fn().mockResolvedValue({ data: '<html><body>Hello <b>world</b></body></html>' }),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        WebContentFetcherAdapter,
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    const adapter = moduleRef.get(WebContentFetcherAdapter);
    adapter.setHttpClient(httpClient as any);
    const result = await adapter.fetch('https://example.com');

    expect(httpClient.get).toHaveBeenCalledWith(
      'https://example.com',
      expect.objectContaining({
        responseType: 'text',
      }),
    );
    expect(result).toMatchObject({ extractedText: 'Hello world' });
    expect(result.contentHash).toHaveLength(64);
    await moduleRef.close();
  });
});
