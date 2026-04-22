import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { S3Service } from '../../common/s3/s3.service';
import { PresignUploadRequestDto } from './dto/presign-upload-request.dto';
import { PresignUploadResponseDto } from './dto/presign-upload-response.dto';
import { CompleteUploadRequestDto } from './dto/complete-upload-request.dto';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { AttachmentMetadataResponseDto } from './dto/attachment-metadata-response.dto';
import { v4 as uuidv4 } from 'uuid';
import * as path from 'path';

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

// Content-type whitelist aligned with S3Service allowlist for early validation
const ALLOWED_CONTENT_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/markdown',
  'text/html',
  'application/json',
  'application/xml',
  'text/csv',
]);

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private prisma: PrismaService,
    private s3Service: S3Service,
  ) {}

  /**
   * Check if user has access to a research project via RBAC
   *
   * User has access if:
   * - They are the project owner, OR
   * - They are an active team member with any role (owner, editor, viewer, commenter)
   *
   * @param researchProjectId - The research project ID
   * @param userId - The user ID to check access for
   * @returns The research project if found and user has access
   * @throws NotFoundException if project doesn't exist
   * @throws ForbiddenException if user doesn't have access
   */
  private async checkProjectAccessOrThrow(researchProjectId: string, userId: string) {
    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      include: {
        teamMembers: {
          where: {
            userId,
            status: 'active',
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    // Check if user is owner
    const isOwner = project.ownerId === userId;

    // Check if user is an active team member
    const isTeamMember = project.teamMembers.length > 0;

    if (!isOwner && !isTeamMember) {
      throw new ForbiddenException('You do not have access to this research project');
    }

    return project;
  }

  /**
   * Validate content-type against allowlist
   * @param contentType MIME type to validate
   * @throws BadRequestException if content-type is not allowed
   */
  private validateContentType(contentType: string): void {
    if (typeof contentType !== 'string' || !contentType.trim()) {
      throw new BadRequestException('Content-Type is required and must be a non-empty string');
    }

    // Normalize content-type (remove parameters like charset)
    const normalizedType = contentType.split(';')[0]?.trim().toLowerCase();
    if (!normalizedType) {
      throw new BadRequestException('Invalid Content-Type format');
    }

    if (!ALLOWED_CONTENT_TYPES.has(normalizedType)) {
      throw new BadRequestException(
        `Content-Type "${contentType}" is not allowed. ` +
          `Allowed types: ${Array.from(ALLOWED_CONTENT_TYPES).join(', ')}`,
      );
    }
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

  private normalizeContentType(contentType: string | null | undefined): string | null {
    if (!contentType) {
      return null;
    }

    const normalized = contentType.split(';')[0]?.trim().toLowerCase();
    return normalized || null;
  }

  private normalizeSha256Checksum(checksum: string): string {
    const normalized = checksum.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalized)) {
      throw new BadRequestException('Checksum must be a valid SHA-256 hex string');
    }

    return normalized;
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
  async presignUpload(userId: string, dto: PresignUploadRequestDto): Promise<PresignUploadResponseDto> {
    // 1. Validate research project access
    await this.checkProjectAccessOrThrow(dto.research_project_id, userId);

    // 2. Enforce size and content-type validation
    if (dto.size_bytes > MAX_UPLOAD_BYTES) {
      throw new BadRequestException(
        `File size ${dto.size_bytes} bytes exceeds maximum allowed size of ${MAX_UPLOAD_BYTES} bytes`,
      );
    }

    // Validate content-type against local whitelist (early rejection)
    this.validateContentType(dto.content_type);

    // 3. Generate S3 key with UUID for uniqueness and safety
    const fileExtension = this.extractSafeExtension(dto.file_name);
    const uniqueId = uuidv4();
    const s3Key = `attachments/${dto.research_project_id}/${uniqueId}${fileExtension}`;

    // 4. Create attachment record with status 'pending'
    let attachment;
    try {
      attachment = await this.prisma.attachment.create({
        data: {
          researchProjectId: dto.research_project_id,
          uploadedBy: userId,
          kind: 'user_upload',
          status: 'pending',
          fileName: dto.file_name,
          contentType: dto.content_type,
          sizeBytes: BigInt(dto.size_bytes),
          s3Key,
        },
      });
    } catch (error) {
      this.logger.error(`Failed to create attachment record: ${error instanceof Error ? error.message : String(error)}`);
      throw new BadRequestException('Failed to create attachment record');
    }

    // 5. Generate presigned upload URL
    // S3Service will also validate content-type as a second line of defense
    let uploadUrl: string;
    try {
      uploadUrl = await this.s3Service.generatePresignedUploadUrl(s3Key, dto.content_type, 900);
    } catch (error) {
      // Clean up attachment record if presigned URL generation fails
      await this.prisma.attachment.delete({ where: { id: attachment.id } }).catch(() => {
        // Ignore cleanup errors
      });

      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to generate presigned upload URL: ${errorMessage}`);

      // Map S3Service validation errors to BadRequestException
      if (errorMessage.includes('Content-Type') || errorMessage.includes('not allowed')) {
        throw new BadRequestException(`Invalid content type: ${errorMessage}`);
      }

      throw new BadRequestException('Failed to generate upload URL');
    }

    // 6. Return response DTO
    return {
      attachment_id: attachment.id,
      upload_url: uploadUrl,
      upload_headers: {
        'Content-Type': dto.content_type,
      },
      expires_in: 900,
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
  async completeUpload(userId: string, dto: CompleteUploadRequestDto): Promise<CompleteUploadResponseDto> {
    // 1. Lookup attachment
    const attachment = await this.prisma.attachment.findUnique({
      where: { id: dto.attachment_id },
    });

    if (!attachment) {
      throw new NotFoundException('Attachment not found');
    }

    // 2. Check project access
    // For MVP, reject non-project attachments (researchProjectId is required)
    if (!attachment.researchProjectId) {
      throw new BadRequestException('Attachment is not associated with a research project');
    }

    await this.checkProjectAccessOrThrow(attachment.researchProjectId, userId);

    // 3. Status handling with idempotency
    if (attachment.status === 'completed') {
      // Idempotent: already completed, just return the current state
      return {
        attachment_id: attachment.id,
        status: 'completed',
      };
    }

    if (attachment.status === 'failed') {
      throw new ConflictException(
        'Cannot complete upload for attachment in failed state. Please initiate a new upload.',
      );
    }

    if (attachment.status !== 'pending') {
      throw new ConflictException(
        `Cannot complete upload for attachment in state "${attachment.status}". Expected state: pending`,
      );
    }

    // 4. Verify uploaded object exists and metadata is consistent before finalizing.
    const objectMetadata = await this.s3Service
      .getObjectMetadata(attachment.s3Key)
      .catch((error: unknown) => {
        const errorMessage = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to read S3 metadata for attachment ${attachment.id}: ${errorMessage}`);
        throw new BadRequestException('Uploaded object not found or inaccessible in object storage');
      });

    if (typeof objectMetadata.sizeBytes === 'number') {
      if (objectMetadata.sizeBytes > MAX_UPLOAD_BYTES) {
        throw new BadRequestException(
          `Uploaded file size ${objectMetadata.sizeBytes} bytes exceeds maximum allowed size of ${MAX_UPLOAD_BYTES} bytes`,
        );
      }

      if (typeof attachment.sizeBytes === 'bigint' && Number(attachment.sizeBytes) !== objectMetadata.sizeBytes) {
        throw new BadRequestException('Uploaded file size does not match presigned metadata');
      }
    }

    const expectedContentType = this.normalizeContentType(attachment.contentType);
    const actualContentType = this.normalizeContentType(objectMetadata.contentType);
    if (expectedContentType && actualContentType && expectedContentType !== actualContentType) {
      throw new BadRequestException(
        `Uploaded content type "${objectMetadata.contentType}" does not match expected "${attachment.contentType}"`,
      );
    }

    // 5. Optional checksum validation (SHA-256 over the uploaded object bytes).
    // For MVP this is only enforced when the client provides checksum.
    const updateData: {
      status: string;
      checksumSha256?: string;
    } = {
      status: 'completed',
    };

    if (dto.checksum) {
      const normalizedChecksum = this.normalizeSha256Checksum(dto.checksum);
      const fileBuffer = await this.s3Service.getFile(attachment.s3Key);
      const calculatedChecksum = createHash('sha256').update(fileBuffer).digest('hex');

      if (calculatedChecksum !== normalizedChecksum) {
        throw new BadRequestException('Provided checksum does not match uploaded file contents');
      }

      updateData.checksumSha256 = normalizedChecksum;
    }

    // 6. Persist update (Prisma handles updatedAt automatically)
    await this.prisma.attachment.update({
      where: { id: attachment.id },
      data: updateData,
    });

    // 7. Return response DTO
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
    includeDownloadUrl: boolean,
  ): Promise<AttachmentMetadataResponseDto> {
    // 1. Lookup attachment
    const attachment = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
    });

    if (!attachment) {
      throw new NotFoundException('Attachment not found');
    }

    // 2. Check project access
    // For MVP, reject non-project attachments
    if (!attachment.researchProjectId) {
      throw new BadRequestException('Attachment is not associated with a research project');
    }

    await this.checkProjectAccessOrThrow(attachment.researchProjectId, userId);

    // 3. Shape base metadata response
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

    // 4. Conditional presigned download URL
    if (includeDownloadUrl && attachment.status === 'completed') {
      try {
        const downloadUrl = await this.s3Service.getPresignedUrl(attachment.s3Key, 3600);
        response.download_url = downloadUrl;
        response.download_expires_in = 3600;
      } catch (error) {
        // Log error but don't fail the request - metadata is still valuable
        this.logger.warn(
          `Failed to generate presigned download URL for attachment ${attachmentId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        // Continue without download URL
      }
    }

    return response;
  }
}
