import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pinecone, RecordMetadata } from '@pinecone-database/pinecone';

@Injectable()
export class PineconeService implements OnModuleInit {
  private readonly logger = new Logger(PineconeService.name);
  private client: Pinecone | null = null;
  private indexName: string = 'researchx-mrp-embeddings';

  constructor(private readonly configService: ConfigService) {}

  /**
   * Explicit init for use outside Nest (e.g. BullMQ workers).
   * Nest apps can rely on onModuleInit() instead.
   */
  async init(): Promise<void> {
    const apiKey = this.configService.get<string>('PINECONE_API_KEY');
    this.indexName = this.configService.get<string>('PINECONE_INDEX_NAME') || 'researchx-mrp-embeddings';

    if (!apiKey) {
      this.logger.warn('PINECONE_API_KEY not set - Pinecone service will not be available');
      return;
    }

    try {
      this.client = new Pinecone({
        apiKey: apiKey.trim(),
      });

      const indexes = await this.client.listIndexes();
      const indexNames = indexes.indexes?.map(i => i.name).join(', ') || 'none';
      this.logger.log(`Pinecone initialized. Available indexes: ${indexNames}`);

      const indexExists = indexes.indexes?.some(i => i.name === this.indexName);
      if (!indexExists && indexNames !== 'none') {
        this.logger.warn(
          `Index "${this.indexName}" not found. Available indexes: ${indexNames}. Please create the index or update PINECONE_INDEX_NAME.`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to initialize Pinecone: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.client = null;
    }
  }

  async onModuleInit() {
    await this.init();
  }

  /**
   * Upsert vectors into the configured Pinecone index.
   * This is a thin wrapper to keep vector writes centralized.
   */
  async upsertVectors(
    vectors: Array<{
      id: string;
      values: number[];
      metadata?: RecordMetadata;
    }>,
  ): Promise<void> {
    if (!this.client) {
      this.logger.warn('Pinecone client not initialized - skipping vector upsert');
      return;
    }

    if (vectors.length === 0) {
      return;
    }

    try {
      const index = this.client.index(this.indexName);

      await index.upsert(
        vectors.map((v) => ({
          id: v.id,
          values: v.values,
          metadata: v.metadata,
        })),
      );
      this.logger.log(`Upserted ${vectors.length} vectors into index ${this.indexName}`);
    } catch (error) {
      this.logger.error(
        `Failed to upsert vectors: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }

  private isPinecone404(error: unknown): boolean {
    const msg = error instanceof Error ? error.message : String(error);
    return msg.includes('404') || msg.includes('HTTP status 404');
  }

  /**
   * Delete all vectors for a specific report version
   * @param reportVersionId The report version ID to delete vectors for
   * @returns Number of vectors deleted
   */
  async deleteVectorsByReportVersion(reportVersionId: string): Promise<number> {
    if (!this.client) {
      this.logger.warn('Pinecone client not initialized - skipping vector deletion');
      return 0;
    }

    try {
      const index = this.client.index(this.indexName);
      const vectorDimension = 3072;

      let deletedCount = 0;
      let hasMore = true;
      const batchSize = 1000;

      while (hasMore) {
        const queryResponse = await index.query({
          vector: new Array(vectorDimension).fill(0),
          topK: batchSize,
          includeMetadata: false,
          includeValues: false,
          filter: {
            report_version_id: { $eq: reportVersionId },
          },
        });

        const vectorIds = queryResponse.matches?.map(match => match.id) || [];

        if (vectorIds.length === 0) {
          hasMore = false;
          break;
        }

        try {
          await index.deleteMany(vectorIds);
          deletedCount += vectorIds.length;
        } catch (deleteErr) {
          if (this.isPinecone404(deleteErr)) {
            this.logger.warn(
              `Pinecone delete returned 404 for report version ${reportVersionId} (serverless index may use different delete API). Continuing.`,
            );
            return 0;
          }
          throw deleteErr;
        }

        if (vectorIds.length < batchSize) {
          hasMore = false;
        }
      }

      this.logger.log(`Deleted ${deletedCount} vectors for report version ${reportVersionId}`);
      return deletedCount;
    } catch (error) {
      if (this.isPinecone404(error)) {
        this.logger.warn(
          `Pinecone returned 404 for report version ${reportVersionId}. Continuing without Pinecone deletion.`,
        );
        return 0;
      }
      this.logger.error(
        `Failed to delete vectors for report version ${reportVersionId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }

  /**
   * Query vectors for RAG (Retrieval-Augmented Generation)
   * @param queryEmbedding The query embedding vector
   * @param filters Metadata filters
   * @param topK Number of results to return
   * @returns Query results with matches
   */
  async queryVectors(
    queryEmbedding: number[],
    filters?: {
      research_project_id?: string;
      report_version_id?: string;
      section_name?: string;
    },
    topK: number = 5,
  ) {
    if (!this.client) {
      throw new Error('Pinecone client not initialized');
    }

    try {
      const index = this.client.index(this.indexName);

      const filter: Record<string, any> = {};
      if (filters?.research_project_id) {
        filter.research_project_id = { $eq: filters.research_project_id };
      }
      if (filters?.report_version_id) {
        filter.report_version_id = { $eq: filters.report_version_id };
      }
      if (filters?.section_name) {
        filter.section_name = { $eq: filters.section_name };
      }

      const queryResponse = await index.query({
        vector: queryEmbedding,
        topK,
        includeMetadata: true,
        includeValues: false,
        ...(Object.keys(filter).length > 0 && { filter }),
      });

      return queryResponse;
    } catch (error) {
      this.logger.error(`Failed to query vectors: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }

  /**
   * Delete vectors by their IDs (batch delete).
   * On 404 (e.g. serverless delete API) logs warning and returns 0 so callers can continue.
   */
  async deleteVectorsByIds(vectorIds: string[]): Promise<number> {
    if (!this.client) {
      this.logger.warn('Pinecone client not initialized - skipping vector deletion');
      return 0;
    }

    if (vectorIds.length === 0) {
      return 0;
    }

    try {
      const index = this.client.index(this.indexName);
      const batchSize = 1000;
      let deletedCount = 0;

      for (let i = 0; i < vectorIds.length; i += batchSize) {
        const batch = vectorIds.slice(i, i + batchSize);
        try {
          await index.deleteMany(batch);
          deletedCount += batch.length;
        } catch (err) {
          if (this.isPinecone404(err)) {
            this.logger.warn(
              'Pinecone delete by IDs returned 404 (serverless index). Skipping vector deletion.',
            );
            return 0;
          }
          throw err;
        }
      }

      this.logger.log(`Deleted ${deletedCount} vectors by IDs`);
      return deletedCount;
    } catch (error) {
      if (this.isPinecone404(error)) {
        this.logger.warn('Pinecone delete by IDs returned 404. Skipping vector deletion.');
        return 0;
      }
      this.logger.error(
        `Failed to delete vectors by IDs: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }

  /**
   * Check if Pinecone service is available
   */
  isAvailable(): boolean {
    return this.client !== null;
  }
}

