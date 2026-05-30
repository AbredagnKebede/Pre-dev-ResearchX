import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { PineconeService } from '../../../common/pinecone/pinecone.service';

/**
 * Service responsible for cleaning up vector embeddings and chunk metadata
 * when report versions are updated or rolled back.
 *
 * This service ensures that stale RAG context is removed from Pinecone
 * and PostgreSQL before new embeddings are generated for a new version.
 */
@Injectable()
export class VectorCleanupService {
  private readonly logger = new Logger(VectorCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pineconeService: PineconeService
  ) {}

  /**
   * Cleanup vectors and chunks for a specific report version.
   *
   * This method is idempotent - safe to call multiple times with the same
   * reportVersionId. It will handle cases where vectors/chunks don't exist.
   *
   * Process:
   * 1. Query mrp_chunks table for all chunks with the given report_version_id
   * 2. Extract pinecone_vector_id from each chunk
   * 3. Delete vectors from Pinecone using vector IDs (batch delete)
   * 4. Delete mrp_chunks rows from PostgreSQL
   * 5. Log cleanup operation results
   *
   * Error Handling:
   * - Pinecone deletion failures: Logged as warnings, operation continues
   * - PostgreSQL deletion failures: Thrown as errors (transactional integrity)
   *
   * @param reportVersionId - The report version ID to cleanup vectors for
   * @throws Error if PostgreSQL deletion fails (transactional integrity)
   */
  async cleanupVectorsForVersion(reportVersionId: string): Promise<void> {
    this.logger.log(
      `Starting vector cleanup for report version: ${reportVersionId}`
    );

    // Step 1: Query mrp_chunks table for all chunks with this report_version_id
    const chunks = await this.prisma.mrpChunk.findMany({
      where: {
        reportVersionId,
      },
      select: {
        id: true,
        pineconeVectorId: true,
      },
    });

    const chunkCount = chunks.length;
    this.logger.log(
      `Found ${chunkCount} chunks to cleanup for report version ${reportVersionId}`
    );

    if (chunkCount === 0) {
      this.logger.log(
        `No chunks found for report version ${reportVersionId} - cleanup complete (idempotent)`
      );
      return;
    }

    // Step 2: Extract pinecone_vector_id from each chunk
    const vectorIds = chunks
      .map(chunk => chunk.pineconeVectorId)
      .filter((id): id is string => Boolean(id));

    const validVectorIds = vectorIds.length;
    const invalidVectorIds = chunkCount - validVectorIds;

    if (invalidVectorIds > 0) {
      this.logger.warn(
        `Found ${invalidVectorIds} chunks with missing or invalid pinecone_vector_id for report version ${reportVersionId}`
      );
    }

    // Step 3: Delete vectors from Pinecone using extracted vector IDs (batch delete)
    let pineconeDeletedCount = 0;
    if (validVectorIds > 0) {
      try {
        if (this.pineconeService.isAvailable()) {
          // Delete vectors by IDs extracted from mrp_chunks (batch delete)
          pineconeDeletedCount =
            await this.pineconeService.deleteVectorsByIds(vectorIds);

          this.logger.log(
            `Successfully deleted ${pineconeDeletedCount} vectors from Pinecone for report version ${reportVersionId}`
          );
        } else {
          this.logger.warn(
            `Pinecone service not available - skipping vector deletion for report version ${reportVersionId}`
          );
        }
      } catch (error) {
        // Pinecone deletion failure should not block the operation
        // Log error but continue with PostgreSQL cleanup
        this.logger.error(
          `Failed to delete vectors from Pinecone for report version ${reportVersionId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        this.logger.warn(
          `Continuing with PostgreSQL cleanup despite Pinecone deletion failure for report version ${reportVersionId}`
        );
      }
    } else {
      this.logger.log(
        `No valid vector IDs found - skipping Pinecone deletion for report version ${reportVersionId}`
      );
    }

    // Step 4: Delete mrp_chunks rows from PostgreSQL
    // This must succeed for transactional integrity
    let postgresDeletedCount = 0;
    try {
      const deleteResult = await this.prisma.mrpChunk.deleteMany({
        where: {
          reportVersionId,
        },
      });

      postgresDeletedCount = deleteResult.count;
      this.logger.log(
        `Successfully deleted ${postgresDeletedCount} chunks from PostgreSQL for report version ${reportVersionId}`
      );
    } catch (error) {
      // PostgreSQL deletion failure is critical - throw error
      this.logger.error(
        `Failed to delete chunks from PostgreSQL for report version ${reportVersionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      throw new Error(
        `Vector cleanup failed: Unable to delete chunks from PostgreSQL for report version ${reportVersionId}. ` +
          `This is a critical error that may affect data integrity.`
      );
    }

    // Step 5: Log cleanup operation summary
    this.logger.log(
      `Vector cleanup completed for report version ${reportVersionId}: ` +
        `${pineconeDeletedCount} vectors deleted from Pinecone, ` +
        `${postgresDeletedCount} chunks deleted from PostgreSQL`
    );

    // Warn if counts don't match (data inconsistency detected)
    if (chunkCount !== postgresDeletedCount) {
      this.logger.warn(
        `Data inconsistency detected: Found ${chunkCount} chunks but deleted ${postgresDeletedCount} from PostgreSQL for report version ${reportVersionId}`
      );
    }
  }
}
