import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import type {
  RetrievedEvidence,
  RetrievalSearchResult,
  RetrievalSourceType,
} from './retrieval.types';

@Injectable()
export class SourceNormalizerService {
  normalize(
    result: RetrievalSearchResult,
    options: {
      extractedText?: string;
      contentHash?: string;
      retrievedAt?: string;
    } = {},
  ): RetrievedEvidence {
    const canonicalUrl = this.canonicalizeUrl(result.url);
    const contentHash = options.contentHash ?? this.sha256(
      [canonicalUrl, result.title, result.snippet ?? '', options.extractedText ?? ''].join('\n'),
    );

    return {
      id: `src-${this.sha256(`${canonicalUrl}:${contentHash}`).slice(0, 16)}`,
      title: result.title.trim(),
      url: canonicalUrl,
      publisher: result.publisher?.trim() || this.extractPublisher(canonicalUrl),
      retrieved_at: options.retrievedAt ?? result.retrievedAt ?? new Date().toISOString(),
      content_hash: contentHash,
      source_type: result.sourceType ?? this.inferSourceType(canonicalUrl),
      credibility_score: this.scoreCredibility(canonicalUrl),
      ...(result.snippet ? { snippet: result.snippet.trim() } : {}),
      ...(options.extractedText ? { extracted_text: options.extractedText } : {}),
    };
  }

  fingerprintQuery(query: string): string {
    return this.sha256(query.trim().replace(/\s+/g, ' ').toLowerCase());
  }

  private canonicalizeUrl(url: string): string {
    const parsed = new URL(url);
    parsed.hash = '';
    parsed.searchParams.sort();
    return parsed.toString();
  }

  private extractPublisher(url: string): string {
    return new URL(url).hostname.replace(/^www\./, '');
  }

  private inferSourceType(url: string): RetrievalSourceType {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname.endsWith('.gov')) return 'government';
    if (hostname.includes('patent')) return 'patent';
    if (hostname.includes('sec.gov') || hostname.includes('regulat')) return 'regulatory';
    if (hostname.includes('crunchbase') || hostname.includes('fund')) return 'funding';
    return 'web';
  }

  private scoreCredibility(url: string): number {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname.endsWith('.gov')) return 0.95;
    if (hostname.endsWith('.edu')) return 0.9;
    if (hostname.includes('sec.gov')) return 0.95;
    if (hostname.includes('patents.google') || hostname.includes('uspto.gov')) return 0.9;
    return 0.7;
  }

  private sha256(input: string): string {
    return createHash('sha256').update(input).digest('hex');
  }
}
