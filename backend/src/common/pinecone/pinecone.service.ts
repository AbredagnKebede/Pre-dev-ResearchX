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
    this.indexName =
      this.configService.get<string>('PINECONE_INDEX_NAME') ||
      'researchx-mrp-embeddings';

    if (!apiKey) {
      this.logger.warn(
        'PINECONE_API_KEY not set - Pinecone service will not be available'
      );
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
          `Index "${this.indexName}" not found. Available indexes: ${indexNames}. Please create the index or update PINECONE_INDEX_NAME.`
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to initialize Pinecone: ${error instanceof Error ? error.message : String(error)}`
      );
      this.client = null;
    }
  }

  async onModuleInit() {
    await this.init();
  }

  /**
   * Pinecone's documented per-upsert request limit is 2 MB. For 3072-dim
   * vectors a single record is ~25 KB JSON-encoded, so a flat 100-vector
   * batch already lands near 2.5 MB and the edge proxy returns 502 under
   * load. We cap at 1.5 MB to leave headroom for metadata bloat and
   * transport overhead.
   */
  private static readonly UPSERT_MAX_BYTES = 1_500_000;
  /**
   * Hard floor on records per request: never exceed this even if records
   * are tiny. Pinecone has no strict count limit, but very large arrays
   * inflate request parse time on their side.
   */
  private static readonly UPSERT_MAX_VECTORS_PER_REQUEST = 100;
  /** Backoff schedule for retrying transient Pinecone 5xx/network errors. */
  private static readonly UPSERT_RETRY_DELAYS_MS = [2_000, 5_000, 10_000];

  /**
   * Upsert vectors into the configured Pinecone index with byte-aware
   * sub-batching and per-request retry on transient (5xx, network) errors.
   * Callers may pass an unbounded payload list — this method internally
   * partitions it into safe-sized requests and surfaces only persistent
   * failures.
   */
  async upsertVectors(
    vectors: Array<{
      id: string;
      values: number[];
      metadata?: RecordMetadata;
    }>
  ): Promise<void> {
    if (!this.client) {
      this.logger.warn(
        'Pinecone client not initialized - skipping vector upsert'
      );
      return;
    }
    if (vectors.length === 0) {
      return;
    }

    const index = this.client.index(this.indexName);
    const subBatches = this.partitionVectorsByBytes(vectors);

    let upserted = 0;
    for (let i = 0; i < subBatches.length; i++) {
      const batch = subBatches[i]!;
      await this.upsertOneBatchWithRetry(
        index,
        batch,
        i + 1,
        subBatches.length
      );
      upserted += batch.length;
    }
    this.logger.log(
      `Upserted ${upserted} vectors into index ${this.indexName} (${subBatches.length} request${subBatches.length === 1 ? '' : 's'})`
    );
  }

  private partitionVectorsByBytes(
    vectors: Array<{ id: string; values: number[]; metadata?: RecordMetadata }>
  ): Array<Array<{ id: string; values: number[]; metadata?: RecordMetadata }>> {
    const batches: Array<
      Array<{ id: string; values: number[]; metadata?: RecordMetadata }>
    > = [];
    let current: Array<{
      id: string;
      values: number[];
      metadata?: RecordMetadata;
    }> = [];
    let currentBytes = 0;
    for (const v of vectors) {
      const recordBytes = this.estimateVectorBytes(v);
      const wouldOverflowBytes =
        currentBytes + recordBytes > PineconeService.UPSERT_MAX_BYTES;
      const wouldOverflowCount =
        current.length >= PineconeService.UPSERT_MAX_VECTORS_PER_REQUEST;
      if (current.length > 0 && (wouldOverflowBytes || wouldOverflowCount)) {
        batches.push(current);
        current = [];
        currentBytes = 0;
      }
      current.push(v);
      currentBytes += recordBytes;
    }
    if (current.length > 0) batches.push(current);
    return batches;
  }

  /**
   * Cheap upper-bound size estimate per record. We don't JSON.stringify the
   * 3072-float array (which would be hot-path expensive); instead we count
   * `~10 bytes per float` (Pinecone serializes them as JSON numbers with
   * full precision, ~8–12 chars + delimiter) plus a fixed overhead for
   * id/metadata. The estimate slightly over-counts on purpose so the byte
   * cap absorbs JSON quoting and HTTP framing.
   */
  private estimateVectorBytes(v: {
    id: string;
    values: number[];
    metadata?: RecordMetadata;
  }): number {
    const valuesBytes = v.values.length * 10;
    const metadataBytes = v.metadata ? JSON.stringify(v.metadata).length : 0;
    const idBytes = v.id.length;
    const structureOverhead = 64;
    return valuesBytes + metadataBytes + idBytes + structureOverhead;
  }

  private async upsertOneBatchWithRetry(
    index: ReturnType<NonNullable<Pinecone['index']>>,
    batch: Array<{ id: string; values: number[]; metadata?: RecordMetadata }>,
    batchNum: number,
    totalBatches: number
  ): Promise<void> {
    const maxAttempts = PineconeService.UPSERT_RETRY_DELAYS_MS.length + 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await index.upsert(
          batch.map(v => ({ id: v.id, values: v.values, metadata: v.metadata }))
        );
        return;
      } catch (error) {
        const last = attempt === maxAttempts;
        if (last || !this.isTransientUpsertError(error)) {
          this.logger.error(
            `Failed to upsert vectors (batch ${batchNum}/${totalBatches}, attempt ${attempt}/${maxAttempts}, ${batch.length} vectors): ${error instanceof Error ? error.message : String(error)}`
          );
          throw error;
        }
        const delayMs = PineconeService.UPSERT_RETRY_DELAYS_MS[attempt - 1]!;
        this.logger.warn(
          `Transient Pinecone upsert error on batch ${batchNum}/${totalBatches} (attempt ${attempt}/${maxAttempts}). Retrying in ${delayMs}ms: ${error instanceof Error ? error.message : String(error)}`
        );
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
  }

  /**
   * Treat Pinecone 5xx and edge/network failures as transient. Do NOT retry
   * 4xx (the Pinecone SDK already wraps 4xx with typed errors and they
   * indicate caller bugs — wrong dim, malformed payload, etc.). The 502
   * scenario from the embeddings worker logs comes through here as either
   * `PineconeUnmappedHttpError` (matched by status text) or as a generic
   * fetch/network error (matched by message).
   */
  private isTransientUpsertError(error: unknown): boolean {
    const msg = error instanceof Error ? error.message : String(error);
    const name = error instanceof Error ? error.name : '';
    if (/\b50[0234]\b/.test(msg)) return true;
    if (/Status:\s*5\d{2}/i.test(msg)) return true;
    if (
      msg.includes('Bad Gateway') ||
      msg.includes('Service Unavailable') ||
      msg.includes('Gateway Timeout')
    )
      return true;
    if (
      msg.includes('ECONNRESET') ||
      msg.includes('ETIMEDOUT') ||
      msg.includes('EAI_AGAIN') ||
      msg.includes('socket hang up')
    )
      return true;
    if (msg.includes('fetch failed')) return true;
    if (name === 'PineconeUnmappedHttpError') return true;
    return false;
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
      this.logger.warn(
        'Pinecone client not initialized - skipping vector deletion'
      );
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
              `Pinecone delete returned 404 for report version ${reportVersionId} (serverless index may use different delete API). Continuing.`
            );
            return 0;
          }
          throw deleteErr;
        }

        if (vectorIds.length < batchSize) {
          hasMore = false;
        }
      }

      this.logger.log(
        `Deleted ${deletedCount} vectors for report version ${reportVersionId}`
      );
      return deletedCount;
    } catch (error) {
      if (this.isPinecone404(error)) {
        this.logger.warn(
          `Pinecone returned 404 for report version ${reportVersionId}. Continuing without Pinecone deletion.`
        );
        return 0;
      }
      this.logger.error(
        `Failed to delete vectors for report version ${reportVersionId}: ${error instanceof Error ? error.message : String(error)}`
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
    topK: number = 5
  ) {
    if (!this.client) {
      throw new Error('Pinecone client not initialized');
    }

    try {
      const index = this.client.index(this.indexName);

      const filter: Record<string, unknown> = {};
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
      this.logger.error(
        `Failed to query vectors: ${error instanceof Error ? error.message : String(error)}`
      );
      throw error;
    }
  }

  /**
   * Delete vectors by their IDs (batch delete).
   * On 404 (e.g. serverless delete API) logs warning and returns 0 so callers can continue.
   */
  async deleteVectorsByIds(vectorIds: string[]): Promise<number> {
    if (!this.client) {
      this.logger.warn(
        'Pinecone client not initialized - skipping vector deletion'
      );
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
              'Pinecone delete by IDs returned 404 (serverless index). Skipping vector deletion.'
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
        this.logger.warn(
          'Pinecone delete by IDs returned 404. Skipping vector deletion.'
        );
        return 0;
      }
      this.logger.error(
        `Failed to delete vectors by IDs: ${error instanceof Error ? error.message : String(error)}`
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
