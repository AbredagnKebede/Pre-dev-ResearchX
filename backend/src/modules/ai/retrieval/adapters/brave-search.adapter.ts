import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { type AxiosInstance } from 'axios';
import type { RetrievalAdapter, RetrievalSearchResult } from '../retrieval.types';

type BraveSearchResponse = {
  web?: {
    results?: Array<{
      title?: string;
      url?: string;
      description?: string;
      profile?: {
        name?: string;
      };
    }>;
  };
};

@Injectable()
export class BraveSearchAdapter implements RetrievalAdapter {
  readonly providerName = 'brave_search';
  private httpClient: AxiosInstance;

  constructor(
    private readonly configService: ConfigService,
  ) {
    this.httpClient = axios.create();
  }

  setHttpClient(httpClient: AxiosInstance): void {
    this.httpClient = httpClient;
  }

  isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  async search(query: string, options: { limit?: number } = {}): Promise<RetrievalSearchResult[]> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return [];
    }

    const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
    const response = await this.httpClient.get<BraveSearchResponse>(
      'https://api.search.brave.com/res/v1/web/search',
      {
        params: {
          q: query,
          count: limit,
          freshness: 'pm',
        },
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip',
          'X-Subscription-Token': apiKey,
        },
        timeout: Number(this.configService.get('RETRIEVAL_SEARCH_TIMEOUT_MS') ?? 8000),
      },
    );

    return (response.data.web?.results ?? [])
      .filter((item): item is Required<Pick<typeof item, 'title' | 'url'>> & typeof item =>
        Boolean(item.title && item.url),
      )
      .map((item) => ({
        title: item.title,
        url: item.url,
        snippet: item.description,
        publisher: item.profile?.name,
        sourceType: 'web',
      }));
  }

  private getApiKey(): string | undefined {
    return this.configService.get<string>('BRAVE_SEARCH_API_KEY') || process.env.BRAVE_SEARCH_API_KEY;
  }
}
