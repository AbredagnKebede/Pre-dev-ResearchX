import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pinecone } from '@pinecone-database/pinecone';

@Injectable()
export class PineconeService implements OnModuleInit {
  private readonly logger = new Logger(PineconeService.name);
  private client: Pinecone | null = null;
  private indexName: string = 'researchx-mrp-embeddings';

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit() {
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

      // Query vectors with metadata filter to find all vectors for this report version
      // Note: Pinecone delete operation requires vector IDs, so we need to query first
      let deletedCount = 0;
      let hasMore = true;
      const batchSize = 1000; // Pinecone query limit

      while (hasMore) {
        // Query to get vector IDs (we only need IDs for deletion)
        const queryResponse = await index.query({
          vector: new Array(1536).fill(0), // Dummy vector for metadata-only query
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

        // Delete vectors by ID
        await index.deleteMany(vectorIds);
        deletedCount += vectorIds.length;

        // If we got fewer results than batch size, we're done
        if (vectorIds.length < batchSize) {
          hasMore = false;
        }
      }

      this.logger.log(`Deleted ${deletedCount} vectors for report version ${reportVersionId}`);
      return deletedCount;
    } catch (error) {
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
   * Delete vectors by their IDs (batch delete)
   * @param vectorIds Array of vector IDs to delete
   * @returns Number of vectors deleted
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
      
      // Pinecone deleteMany can handle up to 1000 IDs per call
      const batchSize = 1000;
      let deletedCount = 0;

      for (let i = 0; i < vectorIds.length; i += batchSize) {
        const batch = vectorIds.slice(i, i + batchSize);
        await index.deleteMany(batch);
        deletedCount += batch.length;
      }

      this.logger.log(`Deleted ${deletedCount} vectors by IDs`);
      return deletedCount;
    } catch (error) {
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

