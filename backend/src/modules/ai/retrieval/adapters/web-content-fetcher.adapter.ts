import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { type AxiosInstance } from 'axios';
import { createHash } from 'crypto';
import type { ContentFetcher } from '../retrieval.types';

@Injectable()
export class WebContentFetcherAdapter implements ContentFetcher {
  private httpClient: AxiosInstance;

  constructor(private readonly configService: ConfigService) {
    this.httpClient = axios.create();
  }

  setHttpClient(httpClient: AxiosInstance): void {
    this.httpClient = httpClient;
  }

  async fetch(
    url: string
  ): Promise<{ extractedText: string; contentHash: string }> {
    this.assertFetchableUrl(url);

    const response = await this.httpClient.get<string>(url, {
      responseType: 'text',
      timeout: Number(
        this.configService.get('RETRIEVAL_FETCH_TIMEOUT_MS') ?? 8000
      ),
      maxContentLength: Number(
        this.configService.get('RETRIEVAL_FETCH_MAX_BYTES') ?? 500_000
      ),
    });

    const extractedText = this.extractText(String(response.data)).slice(
      0,
      8000
    );
    return {
      extractedText,
      contentHash: createHash('sha256').update(extractedText).digest('hex'),
    };
  }

  /**
   * Defense-in-depth SSRF guard. Source URLs originate from a public web
   * search provider, but we still refuse non-HTTP schemes and obviously
   * internal hosts (loopback, RFC1918, link-local / cloud metadata) so a
   * poisoned search result cannot pivot the fetcher at internal services.
   * This is a best-effort host-literal check — it does not resolve DNS — so it
   * is a layer, not a complete SSRF defense.
   */
  private assertFetchableUrl(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error(`Refusing to fetch malformed URL: ${url}`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Refusing to fetch non-HTTP(S) URL: ${url}`);
    }

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (this.isPrivateHost(host)) {
      throw new Error(`Refusing to fetch private/internal host: ${host}`);
    }
  }

  private isPrivateHost(host: string): boolean {
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.localhost')
    ) {
      return true;
    }
    // IPv4 private / link-local ranges (incl. 169.254.169.254 metadata).
    if (/^10\./.test(host)) return true;
    if (/^192\.168\./.test(host)) return true;
    if (/^169\.254\./.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
    // IPv6 unique-local (fc00::/7) and link-local (fe80::/10).
    if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) {
      return true;
    }
    return false;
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
