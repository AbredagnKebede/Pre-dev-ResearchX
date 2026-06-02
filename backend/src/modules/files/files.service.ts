import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { S3Service } from '../../common/s3/s3.service';
import { RedisService } from '../../common/redis/redis.service';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';
import { PresignUploadRequestDto } from './dto/presign-upload-request.dto';
import { PresignUploadResponseDto } from './dto/presign-upload-response.dto';
import { CompleteUploadRequestDto } from './dto/complete-upload-request.dto';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { AttachmentMetadataResponseDto } from './dto/attachment-metadata-response.dto';
import { v4 as uuidv4 } from 'uuid';
import * as path from 'path';
import {
  DEFAULT_FILES_DOWNLOAD_EXPIRES_SECONDS,
  DEFAULT_FILES_MAX_UPLOAD_BYTES,
  DEFAULT_FILES_PENDING_UPLOAD_TTL_SECONDS,
  DEFAULT_FILES_PENDING_UPLOADS_PER_PROJECT,
  DEFAULT_FILES_PENDING_UPLOADS_PER_USER,
  DEFAULT_FILES_PRESIGN_RATE_LIMIT,
  DEFAULT_FILES_PRESIGN_RATE_WINDOW_SECONDS,
  DEFAULT_FILES_UPLOAD_EXPIRES_SECONDS,
  USER_UPLOAD_CONTENT_TYPES,
  readPositiveIntegerEnv,
} from './files.config';

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);
  private readonly maxUploadBytes = readPositiveIntegerEnv(
    'FILES_MAX_UPLOAD_BYTES',
    DEFAULT_FILES_MAX_UPLOAD_BYTES
  );
  private readonly uploadExpiresSeconds = readPositiveIntegerEnv(
    'FILES_UPLOAD_EXPIRES_SECONDS',
    DEFAULT_FILES_UPLOAD_EXPIRES_SECONDS
  );
  private readonly downloadExpiresSeconds = readPositiveIntegerEnv(
    'FILES_DOWNLOAD_EXPIRES_SECONDS',
    DEFAULT_FILES_DOWNLOAD_EXPIRES_SECONDS
  );
  private readonly presignRateLimit = readPositiveIntegerEnv(
    'FILES_PRESIGN_RATE_LIMIT',
    DEFAULT_FILES_PRESIGN_RATE_LIMIT
  );
  private readonly presignRateWindowSeconds = readPositiveIntegerEnv(
    'FILES_PRESIGN_RATE_WINDOW_SECONDS',
    DEFAULT_FILES_PRESIGN_RATE_WINDOW_SECONDS
  );
  private readonly pendingUploadsPerUser = readPositiveIntegerEnv(
    'FILES_PENDING_UPLOADS_PER_USER',
    DEFAULT_FILES_PENDING_UPLOADS_PER_USER
  );
  private readonly pendingUploadsPerProject = readPositiveIntegerEnv(
    'FILES_PENDING_UPLOADS_PER_PROJECT',
    DEFAULT_FILES_PENDING_UPLOADS_PER_PROJECT
  );
  private readonly pendingUploadTtlSeconds = readPositiveIntegerEnv(
    'FILES_PENDING_UPLOAD_TTL_SECONDS',
    DEFAULT_FILES_PENDING_UPLOAD_TTL_SECONDS
  );

  /* istanbul ignore next -- Nest DI constructor parameter metadata has no runtime branch behavior. */
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly accessService: ResearchProjectAccessService,
    private readonly redisService: RedisService
  ) {}

  /**
   * @throws BadRequestException if content-type is missing or not in the
   * upload allowlist. Returns the normalized (lowercased, parameter-stripped)
   * type so the stored value and the S3 policy agree.
   */
  private validateContentType(contentType: string): string {
    if (typeof contentType !== 'string' || !contentType.trim()) {
      throw new BadRequestException(
        'Content-Type is required and must be a non-empty string'
      );
    }

    // Normalize content-type (remove parameters like charset)
    const normalizedType = contentType.split(';')[0]?.trim().toLowerCase();
    if (!normalizedType) {
      throw new BadRequestException('Invalid Content-Type format');
    }

    if (!USER_UPLOAD_CONTENT_TYPES.has(normalizedType)) {
      throw new BadRequestException(
        `Content-Type "${contentType}" is not allowed. ` +
          `Allowed types: ${Array.from(USER_UPLOAD_CONTENT_TYPES).join(', ')}`
      );
    }

    return normalizedType;
  }

  /**
   * Extract safe file extension from filename
   * @param fileName Original filename
   * @returns Extension with leading dot, or empty string if none
   */
  private extractSafeExtension(fileName: string): string {
    const ext = path.extname(fileName).toLowerCase();
    // Only allow alphanumeric and common safe characters in extension
    if (ext && /^\.\w+$/.test(ext)) {
      return ext;
    }
    return '';
  }

  private normalizeContentType(
    contentType: string | null | undefined
  ): string | null {
    if (!contentType) {
      return null;
    }

    const normalized = contentType.split(';')[0]?.trim().toLowerCase();
    return normalized || null;
  }

  private normalizeSha256Checksum(checksum: string): string {
    const normalized = checksum.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalized)) {
      throw new BadRequestException(
        'Checksum must be a valid SHA-256 hex string'
      );
    }

    return normalized;
  }

  private normalizeFileName(fileName: string): string {
    const normalized = fileName.trim();
    if (!normalized) {
      throw new BadRequestException(
        'File name is required and must be a non-empty string'
      );
    }
    return normalized;
  }

  private isS3NotFoundError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
      return false;
    }

    const candidate = error as {
      name?: string;
      $metadata?: { httpStatusCode?: number };
    };
    return (
      candidate.name === 'NoSuchKey' ||
      candidate.name === 'NotFound' ||
      candidate.$metadata?.httpStatusCode === 404
    );
  }

  private async enforcePresignRateLimit(userId: string): Promise<void> {
    const key = `files:presign:${userId}`;
    try {
      const exceeded = await this.redisService.checkRateLimit(
        key,
        this.presignRateLimit,
        this.presignRateWindowSeconds
      );

      if (exceeded) {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            error: 'Too Many Requests',
            message: 'File upload presign rate limit exceeded',
          },
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error(
        `Failed to enforce files presign rate limit for user ${userId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      throw new ServiceUnavailableException(
        'File upload rate limiter is unavailable'
      );
    }
  }

  private async enforcePendingUploadCaps(
    userId: string,
    researchProjectId: string
  ): Promise<void> {
    const activePendingCutoff = new Date(
      Date.now() - this.pendingUploadTtlSeconds * 1000
    );
    const [userPendingCount, projectPendingCount] = await Promise.all([
      this.prisma.attachment.count({
        where: {
          uploadedBy: userId,
          status: 'pending',
          createdAt: { gt: activePendingCutoff },
        },
      }),
      this.prisma.attachment.count({
        where: {
          researchProjectId,
          status: 'pending',
          createdAt: { gt: activePendingCutoff },
        },
      }),
    ]);

    if (userPendingCount >= this.pendingUploadsPerUser) {
      throw new ConflictException('Too many pending uploads for this user');
    }

    if (projectPendingCount >= this.pendingUploadsPerProject) {
      throw new ConflictException(
        'Too many pending uploads for this research project'
      );
    }
  }

  private async withPendingUploadCapLock<T>(
    userId: string,
    researchProjectId: string,
    work: () => Promise<T>
  ): Promise<T> {
    const lockKey = `files:pending-cap:${researchProjectId}:${userId}`;
    const lockToken = uuidv4();
    const lockTtlSeconds = 10;
    const client = this.redisService.getClient();
    let acquired: string | null;

    try {
      acquired = await client.set(
        lockKey,
        lockToken,
        'EX',
        lockTtlSeconds,
        'NX'
      );
    } catch (error) {
      this.logger.error(
        `Failed to acquire files pending cap lock user_id=${userId} research_project_id=${researchProjectId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      throw new ServiceUnavailableException(
        'File upload concurrency guard is unavailable'
      );
    }

    if (acquired !== 'OK') {
      throw new ConflictException('Upload initialization already in progress');
    }

    try {
      return await work();
    } finally {
      await client
        .eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
          1,
          lockKey,
          lockToken
        )
        .catch((error: unknown) => {
          this.logger.error(
            `Failed to release files pending cap lock user_id=${userId} research_project_id=${researchProjectId}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        });
    }
  }

  /**
   * Generate presigned upload URL for a file
   *
   * Creates an attachment record with status 'pending' and returns a presigned URL
   * for the client to upload the file directly to S3.
   *
   * @param userId - The authenticated user ID
   * @param dto - Presign upload request DTO
   * @returns Presigned upload URL and attachment metadata
   * @throws NotFoundException if research project not found
   * @throws ForbiddenException if user doesn't have access to project
   * @throws BadRequestException if validation fails (invalid content-type, size, etc.)
   */
  async presignUpload(
    userId: string,
    dto: PresignUploadRequestDto
  ): Promise<PresignUploadResponseDto> {
    await this.enforcePresignRateLimit(userId);
    await this.accessService.assertCanUploadAttachment(
      dto.research_project_id,
      userId
    );

    if (dto.size_bytes > this.maxUploadBytes) {
      throw new BadRequestException(
        `File size ${dto.size_bytes} bytes exceeds maximum allowed size of ${this.maxUploadBytes} bytes`
      );
    }

    const normalizedFileName = this.normalizeFileName(dto.file_name);
    const normalizedContentType = this.validateContentType(dto.content_type);

    // Generated UUID keys prevent user-controlled filenames from influencing storage paths.
    const fileExtension = this.extractSafeExtension(normalizedFileName);
    const uniqueId = uuidv4();
    const s3Key = `attachments/${dto.research_project_id}/${uniqueId}${fileExtension}`;

    const attachment = await this.withPendingUploadCapLock(
      userId,
      dto.research_project_id,
      async () => {
        await this.enforcePendingUploadCaps(userId, dto.research_project_id);

        try {
          return await this.prisma.attachment.create({
            data: {
              researchProjectId: dto.research_project_id,
              uploadedBy: userId,
              kind: 'user_upload',
              status: 'pending',
              fileName: normalizedFileName,
              contentType: normalizedContentType,
              sizeBytes: BigInt(dto.size_bytes),
              s3Key,
            },
          });
        } catch (error) {
          this.logger.error(
            `Failed to create attachment record: ${error instanceof Error ? error.message : String(error)}`
          );
          throw new InternalServerErrorException(
            'Failed to initialize file upload'
          );
        }
      }
    );

    let uploadPost: { url: string; fields: Record<string, string> };
    try {
      uploadPost = await this.s3Service.generatePresignedPostUpload(
        s3Key,
        normalizedContentType,
        this.maxUploadBytes,
        this.uploadExpiresSeconds
      );
    } catch (error) {
      await this.prisma.attachment
        .delete({ where: { id: attachment.id } })
        .catch(() => {
          this.logger.warn(
            `Failed to delete pending attachment ${attachment.id} after S3 presign failure`
          );
        });

      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to generate presigned upload URL: ${errorMessage}`
      );

      if (
        errorMessage.includes('Content-Type') ||
        errorMessage.includes('not allowed')
      ) {
        throw new BadRequestException(`Invalid content type: ${errorMessage}`);
      }

      throw new InternalServerErrorException('Failed to generate upload URL');
    }

    this.logger.log(
      `Initialized file upload attachment_id=${attachment.id} research_project_id=${dto.research_project_id} user_id=${userId}`
    );

    return {
      attachment_id: attachment.id,
      upload_method: 'POST',
      upload_url: uploadPost.url,
      upload_fields: uploadPost.fields,
      expires_in: this.uploadExpiresSeconds,
    };
  }

  /**
   * Complete an upload by updating attachment status to 'completed'
   *
   * This endpoint is called after the client successfully uploads the file to S3
   * using the presigned URL. It updates the attachment metadata and optionally
   * stores a checksum for future verification.
   *
   * @param userId - The authenticated user ID
   * @param dto - Complete upload request DTO
   * @returns Attachment ID and completion status
   * @throws NotFoundException if attachment not found
   * @throws ForbiddenException if user doesn't have access to project
   * @throws ConflictException if attachment is in a terminal state incompatible with completion
   */
  async completeUpload(
    userId: string,
    dto: CompleteUploadRequestDto
  ): Promise<CompleteUploadResponseDto> {
    const attachment = await this.prisma.attachment
      .findUnique({
        where: { id: dto.attachment_id },
      })
      .catch((error: unknown) => {
        this.logger.error(
          `Failed to load attachment ${dto.attachment_id}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        throw new InternalServerErrorException('Failed to load attachment');
      });

    if (!attachment) {
      throw new NotFoundException('Attachment not found');
    }

    if (!attachment.researchProjectId) {
      throw new BadRequestException(
        'Attachment is not associated with a research project'
      );
    }

    await this.accessService.assertCanUploadAttachment(
      attachment.researchProjectId,
      userId
    );

    if (attachment.status === 'completed') {
      return {
        attachment_id: attachment.id,
        status: 'completed',
      };
    }

    if (attachment.status === 'failed') {
      throw new ConflictException(
        'Cannot complete upload for attachment in failed state. Please initiate a new upload.'
      );
    }

    if (attachment.status !== 'pending') {
      throw new ConflictException(
        `Cannot complete upload for attachment in state "${attachment.status}". Expected state: pending`
      );
    }

    const objectMetadata = await this.s3Service
      .getObjectMetadata(attachment.s3Key)
      .catch((error: unknown) => {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Failed to read S3 metadata for attachment ${attachment.id}: ${errorMessage}`
        );
        if (this.isS3NotFoundError(error)) {
          throw new BadRequestException(
            'Uploaded object not found or inaccessible in object storage'
          );
        }
        throw new InternalServerErrorException(
          'Failed to validate uploaded object'
        );
      });

    if (typeof objectMetadata.sizeBytes === 'number') {
      if (objectMetadata.sizeBytes > this.maxUploadBytes) {
        throw new BadRequestException(
          `Uploaded file size ${objectMetadata.sizeBytes} bytes exceeds maximum allowed size of ${this.maxUploadBytes} bytes`
        );
      }

      if (
        typeof attachment.sizeBytes === 'bigint' &&
        Number(attachment.sizeBytes) !== objectMetadata.sizeBytes
      ) {
        throw new BadRequestException(
          'Uploaded file size does not match presigned metadata'
        );
      }
    }

    const expectedContentType = this.normalizeContentType(
      attachment.contentType
    );
    const actualContentType = this.normalizeContentType(
      objectMetadata.contentType
    );
    if (
      expectedContentType &&
      actualContentType &&
      expectedContentType !== actualContentType
    ) {
      throw new BadRequestException(
        `Uploaded content type "${objectMetadata.contentType}" does not match expected "${attachment.contentType}"`
      );
    }

    const updateData: {
      status: string;
      checksumSha256?: string;
    } = {
      status: 'completed',
    };

    if (dto.checksum) {
      const normalizedChecksum = this.normalizeSha256Checksum(dto.checksum);
      const fileBuffer = await this.s3Service
        .getFile(attachment.s3Key)
        .catch((error: unknown) => {
          this.logger.error(
            `Failed to read uploaded object for checksum attachment_id=${attachment.id}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          throw new InternalServerErrorException(
            'Failed to validate uploaded checksum'
          );
        });
      const calculatedChecksum = createHash('sha256')
        .update(fileBuffer)
        .digest('hex');

      if (calculatedChecksum !== normalizedChecksum) {
        this.logger.warn(
          `Checksum mismatch for attachment_id=${attachment.id} user_id=${userId}`
        );
        throw new BadRequestException(
          'Provided checksum does not match uploaded file contents'
        );
      }

      updateData.checksumSha256 = normalizedChecksum;
    }

    const transition = await this.prisma.attachment
      .updateMany({
        where: { id: attachment.id, status: 'pending' },
        data: updateData,
      })
      .catch((error: unknown) => {
        this.logger.error(
          `Failed to complete attachment ${attachment.id}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        throw new InternalServerErrorException('Failed to complete upload');
      });

    if (transition.count === 0) {
      const current = await this.prisma.attachment.findUnique({
        where: { id: attachment.id },
        select: { status: true },
      });

      if (current?.status === 'completed') {
        return {
          attachment_id: attachment.id,
          status: 'completed',
        };
      }

      throw new ConflictException(
        'Attachment state changed before upload completion could be finalized'
      );
    }

    this.logger.log(
      `Completed file upload attachment_id=${attachment.id} user_id=${userId}`
    );

    return {
      attachment_id: attachment.id,
      status: 'completed',
    };
  }

  /**
   * Get attachment metadata and optionally a presigned download URL
   *
   * Returns attachment metadata including file name, size, content type, etc.
   * Optionally includes a presigned download URL if the attachment is completed.
   *
   * @param userId - The authenticated user ID
   * @param attachmentId - The attachment ID
   * @param includeDownloadUrl - Whether to include presigned download URL (only if status is 'completed')
   * @returns Attachment metadata with optional download URL
   * @throws NotFoundException if attachment not found
   * @throws ForbiddenException if user doesn't have access to project
   */
  async getAttachment(
    userId: string,
    attachmentId: string,
    includeDownloadUrl: boolean
  ): Promise<AttachmentMetadataResponseDto> {
    const attachment = await this.prisma.attachment
      .findUnique({
        where: { id: attachmentId },
      })
      .catch((error: unknown) => {
        this.logger.error(
          `Failed to load attachment ${attachmentId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        throw new InternalServerErrorException('Failed to load attachment');
      });

    if (!attachment) {
      throw new NotFoundException('Attachment not found');
    }

    if (!attachment.researchProjectId) {
      throw new BadRequestException(
        'Attachment is not associated with a research project'
      );
    }

    if (includeDownloadUrl) {
      await this.accessService.assertCanDownloadAttachment(
        attachment.researchProjectId,
        userId
      );
    } else {
      await this.accessService.assertCanReadAttachment(
        attachment.researchProjectId,
        userId
      );
    }

    const response: AttachmentMetadataResponseDto = {
      attachment_id: attachment.id,
      research_project_id: attachment.researchProjectId,
      kind: attachment.kind,
      status: attachment.status,
      file_name: attachment.fileName,
      content_type: attachment.contentType,
      size_bytes: attachment.sizeBytes ? Number(attachment.sizeBytes) : null,
      checksum: attachment.checksumSha256,
      created_by: attachment.uploadedBy ?? null,
      created_at: attachment.createdAt.toISOString(),
    };

    if (includeDownloadUrl && attachment.status === 'completed') {
      try {
        const downloadUrl = await this.s3Service.getPresignedUrl(
          attachment.s3Key,
          this.downloadExpiresSeconds
        );
        response.download_url = downloadUrl;
        response.download_expires_in = this.downloadExpiresSeconds;
      } catch (error) {
        this.logger.error(
          `Failed to generate presigned download URL for attachment ${attachmentId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        throw new InternalServerErrorException(
          'Failed to generate download URL'
        );
      }
    }

    return response;
  }
}
