import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SourceNormalizerService } from './source-normalizer.service';
import { BraveSearchAdapter } from './adapters/brave-search.adapter';
import { WebContentFetcherAdapter } from './adapters/web-content-fetcher.adapter';
import { RetrievalEvidenceUnavailableError } from './retrieval.errors';
import type { RetrievalResult, RetrievalTaskInput } from './retrieval.types';

export const RETRIEVAL_POLICY_VERSION = 'retrieval-v1';

@Injectable()
export class RetrievalOrchestrationService {
  private readonly logger = new Logger(RetrievalOrchestrationService.name);

  constructor(
    private readonly sourceNormalizer: SourceNormalizerService,
    private readonly searchAdapter: BraveSearchAdapter,
    private readonly contentFetcher: WebContentFetcherAdapter,
    private readonly configService: ConfigService
  ) {}

  isConfigured(): boolean {
    return this.searchAdapter.isConfigured();
  }

  async retrieveForExpertTask(
    input: RetrievalTaskInput
  ): Promise<RetrievalResult> {
    const query = this.buildQuery(input);
    const retrievedAt = new Date().toISOString();

    if (!this.searchAdapter.isConfigured()) {
      throw new RetrievalEvidenceUnavailableError(
        'Research retrieval provider is not configured; refusing verified task completion without evidence.',
        'RETRIEVAL_PROVIDER_NOT_CONFIGURED'
      );
    }

    const limit = Number(this.configService.get('RETRIEVAL_MAX_SOURCES') ?? 5);
    const searchResults = await this.searchAdapter.search(query, { limit });

    if (searchResults.length === 0) {
      throw new RetrievalEvidenceUnavailableError(
        'No retrieved sources were available for this expert task; refusing verified task completion without evidence.',
        'RETRIEVAL_NO_SOURCES'
      );
    }

    const shouldFetchPages =
      this.configService.get('RETRIEVAL_FETCH_PAGES') === 'true';
    const sources = [];
    for (const result of searchResults.slice(0, limit)) {
      if (!shouldFetchPages) {
        sources.push(this.sourceNormalizer.normalize(result, { retrievedAt }));
        continue;
      }

      try {
        const fetched = await this.contentFetcher.fetch(result.url);
        sources.push(
          this.sourceNormalizer.normalize(result, {
            retrievedAt,
            extractedText: fetched.extractedText,
            contentHash: fetched.contentHash,
          })
        );
      } catch (error) {
        this.logger.warn(
          `Source fetch failed for ${result.url}: ${error instanceof Error ? error.message : String(error)}`
        );
        sources.push(this.sourceNormalizer.normalize(result, { retrievedAt }));
      }
    }

    if (sources.length === 0) {
      throw new RetrievalEvidenceUnavailableError(
        'Retrieved source normalization produced no usable evidence.',
        'RETRIEVAL_NORMALIZATION_EMPTY'
      );
    }

    return {
      sources,
      metadata: {
        provider: this.searchAdapter.providerName,
        query,
        query_fingerprint: this.sourceNormalizer.fingerprintQuery(query),
        retrieval_policy_version: RETRIEVAL_POLICY_VERSION,
        retrieved_at: retrievedAt,
        degraded: false,
      },
    };
  }

  private buildQuery(input: RetrievalTaskInput): string {
    const project = input.research_project;
    return [
      project.title,
      project.industry,
      input.task_name,
      input.assigned_agent.replace(/_/g, ' '),
      project.description,
      project.targetLocations?.join(' '),
      project.constraints?.join(' '),
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}
