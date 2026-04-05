import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { type AxiosInstance } from 'axios';
import { createHash } from 'crypto';
import type { ContentFetcher } from '../retrieval.types';

@Injectable()
export class WebContentFetcherAdapter implements ContentFetcher {
  private httpClient: AxiosInstance;

  constructor(
    private readonly configService: ConfigService,
  ) {
    this.httpClient = axios.create();
  }

  setHttpClient(httpClient: AxiosInstance): void {
    this.httpClient = httpClient;
  }

  async fetch(url: string): Promise<{ extractedText: string; contentHash: string }> {
    const response = await this.httpClient.get<string>(url, {
      responseType: 'text',
      timeout: Number(this.configService.get('RETRIEVAL_FETCH_TIMEOUT_MS') ?? 8000),
      maxContentLength: Number(this.configService.get('RETRIEVAL_FETCH_MAX_BYTES') ?? 500_000),
    });

    const extractedText = this.extractText(String(response.data)).slice(0, 8000);
    return {
      extractedText,
      contentHash: createHash('sha256').update(extractedText).digest('hex'),
    };
  }

  private extractText(htmlOrText: string): string {
    return htmlOrText
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}
