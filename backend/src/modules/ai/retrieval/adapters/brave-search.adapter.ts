import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError, type AxiosInstance } from 'axios';
import { RetrievalTransientError } from '../retrieval.errors';
import type {
  RetrievalAdapter,
  RetrievalSearchResult,
} from '../retrieval.types';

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

  constructor(private readonly configService: ConfigService) {
    this.httpClient = axios.create();
  }

  setHttpClient(httpClient: AxiosInstance): void {
    this.httpClient = httpClient;
  }

  isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  private isTransient(error: unknown): boolean {
    if (!axios.isAxiosError(error)) return false;
    const code = error.code ?? '';
    if (
      [
        'ECONNABORTED',
        'ETIMEDOUT',
        'ECONNRESET',
        'ENOTFOUND',
        'ECONNREFUSED',
      ].includes(code)
    ) {
      return true;
    }
    const status = error.response?.status;
    return status === 429 || (typeof status === 'number' && status >= 500);
  }

  private mapResults(response: BraveSearchResponse): RetrievalSearchResult[] {
    return (response.web?.results ?? [])
      .filter(
        (
          item
        ): item is Required<Pick<typeof item, 'title' | 'url'>> & typeof item =>
          Boolean(item.title && item.url)
      )
      .map(item => ({
        title: item.title,
        url: item.url,
        snippet: item.description,
        publisher: item.profile?.name,
        sourceType: 'web',
      }));
  }

  async search(
    query: string,
    options: { limit?: number } = {}
  ): Promise<RetrievalSearchResult[]> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return [];
    }

    const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
    const timeout = Number(
      this.configService.get('RETRIEVAL_SEARCH_TIMEOUT_MS') ?? 30000
    );
    const maxRetries = Number(
      this.configService.get('RETRIEVAL_SEARCH_MAX_RETRIES') ?? 2
    );

    // In-adapter retries absorb sub-second blips; only exhausted transients surface
    // as `RetrievalTransientError` so the task layer can schedule a BullMQ retry.
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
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
            timeout,
          }
        );

        return this.mapResults(response.data);
      } catch (error) {
        lastError = error;
        if (this.isTransient(error) && attempt < maxRetries) {
          const backoffMs = 250 * 2 ** attempt;
          await new Promise(r => setTimeout(r, backoffMs));
          continue;
        }
        break;
      }
    }

    if (this.isTransient(lastError)) {
      const axiosErr = lastError as AxiosError;
      throw new RetrievalTransientError(
        `Brave Search transient failure (${axiosErr.code ?? axiosErr.response?.status}) after ${maxRetries + 1} attempt(s): ${axiosErr.message}`,
        'RETRIEVAL_SEARCH_TRANSIENT',
        lastError
      );
    }
    throw lastError;
  }

  private getApiKey(): string | undefined {
    return (
      this.configService.get<string>('BRAVE_SEARCH_API_KEY') ||
      process.env.BRAVE_SEARCH_API_KEY
    );
  }
}
