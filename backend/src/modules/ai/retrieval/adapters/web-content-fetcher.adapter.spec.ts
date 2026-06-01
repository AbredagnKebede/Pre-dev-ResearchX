import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AxiosInstance } from 'axios';
import { WebContentFetcherAdapter } from './web-content-fetcher.adapter';

describe('WebContentFetcherAdapter', () => {
  it('compiles in a Nest module when no HTTP client override is registered', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        WebContentFetcherAdapter,
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    expect(moduleRef.get(WebContentFetcherAdapter)).toBeInstanceOf(
      WebContentFetcherAdapter
    );
    await moduleRef.close();
  });

  it('uses a setter-wired HTTP client without adding a Nest constructor dependency', async () => {
    const httpClient = {
      get: jest.fn().mockResolvedValue({
        data: '<html><body>Hello <b>world</b></body></html>',
      }),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        WebContentFetcherAdapter,
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    const adapter = moduleRef.get(WebContentFetcherAdapter);
    adapter.setHttpClient(httpClient as unknown as AxiosInstance);
    const result = await adapter.fetch('https://example.com');

    expect(httpClient.get).toHaveBeenCalledWith(
      'https://example.com',
      expect.objectContaining({
        responseType: 'text',
      })
    );
    expect(result).toMatchObject({ extractedText: 'Hello world' });
    expect(result.contentHash).toHaveLength(64);
    await moduleRef.close();
  });

  it('refuses non-HTTP schemes and internal hosts without issuing a request', async () => {
    const httpClient = { get: jest.fn() };
    const adapter = new WebContentFetcherAdapter({
      get: jest.fn(),
    } as unknown as ConfigService);
    adapter.setHttpClient(httpClient as unknown as AxiosInstance);

    await expect(adapter.fetch('file:///etc/passwd')).rejects.toThrow(
      'non-HTTP(S)'
    );
    await expect(
      adapter.fetch('http://169.254.169.254/latest/meta-data')
    ).rejects.toThrow('private/internal host');
    await expect(adapter.fetch('http://localhost:8080/admin')).rejects.toThrow(
      'private/internal host'
    );
    await expect(adapter.fetch('http://10.0.0.5/internal')).rejects.toThrow(
      'private/internal host'
    );
    await expect(adapter.fetch('not a url')).rejects.toThrow('malformed URL');
    expect(httpClient.get).not.toHaveBeenCalled();
  });
});
