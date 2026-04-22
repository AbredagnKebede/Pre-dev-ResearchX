import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';
import { createHash } from 'crypto';
import { FilesService } from './files.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { S3Service } from '../../common/s3/s3.service';
import { PresignUploadRequestDto } from './dto/presign-upload-request.dto';
import { CompleteUploadRequestDto } from './dto/complete-upload-request.dto';

describe('FilesService', () => {
  let service: FilesService;
  let prismaService: jest.Mocked<PrismaService>;
  let s3Service: jest.Mocked<S3Service>;

  const mockUserId = 'user-123';
  const mockProjectId = 'project-123';
  const mockAttachmentId = 'attachment-123';

  const mockProject = {
    id: mockProjectId,
    ownerId: mockUserId,
    teamMembers: [],
  };

  const mockAttachment = {
    id: mockAttachmentId,
    researchProjectId: mockProjectId,
    uploadedBy: mockUserId,
    kind: 'user_upload',
    status: 'pending',
    fileName: 'test.pdf',
    contentType: 'application/pdf',
    sizeBytes: BigInt(1024),
    checksumSha256: null,
    s3Key: `attachments/${mockProjectId}/uuid.pdf`,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    const mockPrismaService = {
      researchProject: {
        findUnique: jest.fn(),
      },
      attachment: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
    };

    const mockS3Service = {
      generatePresignedUploadUrl: jest.fn(),
      getPresignedUrl: jest.fn(),
      getObjectMetadata: jest.fn(),
      getFile: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FilesService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: S3Service,
          useValue: mockS3Service,
        },
      ],
    }).compile();

    service = module.get<FilesService>(FilesService);
    prismaService = module.get(PrismaService);
    s3Service = module.get(S3Service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('presignUpload', () => {
    const validDto: PresignUploadRequestDto = {
      research_project_id: mockProjectId,
      file_name: 'test.pdf',
      content_type: 'application/pdf',
      size_bytes: 1024,
    };

    it('should successfully generate presigned upload URL', async () => {
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      prismaService.attachment.create = jest.fn().mockResolvedValue(mockAttachment);
      s3Service.generatePresignedUploadUrl = jest.fn().mockResolvedValue('https://s3.example.com/presigned-url');

      const result = await service.presignUpload(mockUserId, validDto);

      expect(result).toHaveProperty('attachment_id');
      expect(result).toHaveProperty('upload_url', 'https://s3.example.com/presigned-url');
      expect(result).toHaveProperty('upload_headers');
      expect(result.upload_headers['Content-Type']).toBe('application/pdf');
      expect(result.expires_in).toBe(900);
      expect(prismaService.attachment.create).toHaveBeenCalled();
      expect(s3Service.generatePresignedUploadUrl).toHaveBeenCalled();
    });

    it('should throw ForbiddenException if user does not have access to project', async () => {
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue({
        ...mockProject,
        ownerId: 'different-user',
      });

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(ForbiddenException);
      expect(prismaService.attachment.create).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if project does not exist', async () => {
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(null);

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if file size exceeds maximum', async () => {
      const largeDto = { ...validDto, size_bytes: 21 * 1024 * 1024 }; // 21 MB

      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      await expect(service.presignUpload(mockUserId, largeDto)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if content type is not allowed', async () => {
      const invalidDto = { ...validDto, content_type: 'application/x-executable' };

      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      await expect(service.presignUpload(mockUserId, invalidDto)).rejects.toThrow(BadRequestException);
    });

    it('should allow access for active team member', async () => {
      const projectWithTeamMember = {
        ...mockProject,
        ownerId: 'different-user',
        teamMembers: [{ userId: mockUserId, status: 'active' }],
      };

      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(projectWithTeamMember);
      prismaService.attachment.create = jest.fn().mockResolvedValue(mockAttachment);
      s3Service.generatePresignedUploadUrl = jest.fn().mockResolvedValue('https://s3.example.com/presigned-url');

      const result = await service.presignUpload(mockUserId, validDto);

      expect(result).toHaveProperty('attachment_id');
      expect(prismaService.attachment.create).toHaveBeenCalled();
    });

    it('should clean up attachment if presigned URL generation fails', async () => {
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      prismaService.attachment.create = jest.fn().mockResolvedValue(mockAttachment);
      s3Service.generatePresignedUploadUrl = jest.fn().mockRejectedValue(new Error('S3 error'));
      prismaService.attachment.delete = jest.fn().mockResolvedValue(mockAttachment);

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(BadRequestException);
      expect(prismaService.attachment.delete).toHaveBeenCalledWith({ where: { id: mockAttachmentId } });
    });

    it('should throw BadRequestException when attachment creation fails', async () => {
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      prismaService.attachment.create = jest.fn().mockRejectedValue(new Error('DB unavailable'));

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(BadRequestException);
      expect(s3Service.generatePresignedUploadUrl).not.toHaveBeenCalled();
    });

    it('should map S3 content-type validation failures to BadRequestException', async () => {
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      prismaService.attachment.create = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.attachment.delete = jest.fn().mockResolvedValue(mockAttachment);
      s3Service.generatePresignedUploadUrl = jest
        .fn()
        .mockRejectedValue(new Error('Content-Type "text/javascript" is not allowed'));

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(BadRequestException);
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow('Invalid content type');
      expect(prismaService.attachment.delete).toHaveBeenCalledWith({ where: { id: mockAttachmentId } });
    });

    it('should strip unsafe file extensions from generated S3 key', async () => {
      const dtoWithUnsafeExtension = {
        ...validDto,
        file_name: 'invoice.pdf%0a',
      };

      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      prismaService.attachment.create = jest.fn().mockResolvedValue(mockAttachment);
      s3Service.generatePresignedUploadUrl = jest.fn().mockResolvedValue('https://s3.example.com/presigned-url');

      await service.presignUpload(mockUserId, dtoWithUnsafeExtension);

      expect(prismaService.attachment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            s3Key: expect.stringMatching(new RegExp(`^attachments/${mockProjectId}/[^/.]+$`)),
          }),
        }),
      );
    });
  });

  describe('completeUpload', () => {
    const checksumPayload = Buffer.from('checksum-verification-content');
    const validChecksum = createHash('sha256').update(checksumPayload).digest('hex');

    const validDto: CompleteUploadRequestDto = {
      attachment_id: mockAttachmentId,
      checksum: validChecksum,
    };

    it('should successfully complete upload for pending attachment', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getObjectMetadata = jest.fn().mockResolvedValue({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: mockAttachment.contentType,
        eTag: 'etag-123',
      });
      s3Service.getFile = jest.fn().mockResolvedValue(checksumPayload);
      prismaService.attachment.update = jest.fn().mockResolvedValue({
        ...mockAttachment,
        status: 'completed',
        checksumSha256: validChecksum,
      });

      const result = await service.completeUpload(mockUserId, validDto);

      expect(result.attachment_id).toBe(mockAttachmentId);
      expect(result.status).toBe('completed');
      expect(prismaService.attachment.update).toHaveBeenCalledWith({
        where: { id: mockAttachmentId },
        data: { status: 'completed', checksumSha256: validChecksum },
      });
    });

    it('should be idempotent if attachment is already completed', async () => {
      const completedAttachment = { ...mockAttachment, status: 'completed' };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(completedAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      const result = await service.completeUpload(mockUserId, validDto);

      expect(result.status).toBe('completed');
      expect(prismaService.attachment.update).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if attachment does not exist', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(null);

      await expect(service.completeUpload(mockUserId, validDto)).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if user does not have access', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue({
        ...mockProject,
        ownerId: 'different-user',
      });

      await expect(service.completeUpload(mockUserId, validDto)).rejects.toThrow(ForbiddenException);
    });

    it('should throw ConflictException if attachment is in failed state', async () => {
      const failedAttachment = { ...mockAttachment, status: 'failed' };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(failedAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      await expect(service.completeUpload(mockUserId, validDto)).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException if attachment is in unexpected state', async () => {
      const processingAttachment = { ...mockAttachment, status: 'processing' };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(processingAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      await expect(service.completeUpload(mockUserId, validDto)).rejects.toThrow(ConflictException);
    });

    it('should complete upload without checksum if not provided', async () => {
      const dtoWithoutChecksum = { attachment_id: mockAttachmentId };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getObjectMetadata = jest.fn().mockResolvedValue({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: mockAttachment.contentType,
        eTag: 'etag-123',
      });
      prismaService.attachment.update = jest.fn().mockResolvedValue({
        ...mockAttachment,
        status: 'completed',
      });

      const result = await service.completeUpload(mockUserId, dtoWithoutChecksum);

      expect(result.status).toBe('completed');
      expect(prismaService.attachment.update).toHaveBeenCalledWith({
        where: { id: mockAttachmentId },
        data: { status: 'completed' },
      });
    });

    it('should throw BadRequestException when object is missing from storage', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getObjectMetadata = jest.fn().mockRejectedValue(new Error('NotFound'));

      await expect(service.completeUpload(mockUserId, validDto)).rejects.toThrow(BadRequestException);
      expect(prismaService.attachment.update).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException for mismatched storage size', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getObjectMetadata = jest.fn().mockResolvedValue({
        sizeBytes: 999999,
        contentType: mockAttachment.contentType,
        eTag: 'etag-123',
      });

      await expect(service.completeUpload(mockUserId, validDto)).rejects.toThrow(BadRequestException);
      expect(prismaService.attachment.update).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException for mismatched content type', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getObjectMetadata = jest.fn().mockResolvedValue({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: 'text/plain',
        eTag: 'etag-123',
      });

      await expect(service.completeUpload(mockUserId, validDto)).rejects.toThrow(BadRequestException);
      expect(prismaService.attachment.update).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException for invalid checksum format', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getObjectMetadata = jest.fn().mockResolvedValue({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: mockAttachment.contentType,
        eTag: 'etag-123',
      });

      await expect(
        service.completeUpload(mockUserId, { attachment_id: mockAttachmentId, checksum: 'abc123' }),
      ).rejects.toThrow(BadRequestException);
      expect(prismaService.attachment.update).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException for checksum mismatch', async () => {
      const wrongChecksum = createHash('sha256').update('different-content').digest('hex');
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getObjectMetadata = jest.fn().mockResolvedValue({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: mockAttachment.contentType,
        eTag: 'etag-123',
      });
      s3Service.getFile = jest.fn().mockResolvedValue(checksumPayload);

      await expect(
        service.completeUpload(mockUserId, { attachment_id: mockAttachmentId, checksum: wrongChecksum }),
      ).rejects.toThrow(BadRequestException);
      expect(prismaService.attachment.update).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException if attachment has no research project', async () => {
      const attachmentWithoutProject = { ...mockAttachment, researchProjectId: null };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(attachmentWithoutProject);

      await expect(service.completeUpload(mockUserId, validDto)).rejects.toThrow(BadRequestException);
    });
  });

  describe('getAttachment', () => {
    it('should return attachment metadata without download URL by default', async () => {
      const completedAttachment = { ...mockAttachment, status: 'completed' };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(completedAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      const result = await service.getAttachment(mockUserId, mockAttachmentId, false);

      expect(result.attachment_id).toBe(mockAttachmentId);
      expect(result.status).toBe('completed');
      expect(result.download_url).toBeUndefined();
      expect(s3Service.getPresignedUrl).not.toHaveBeenCalled();
    });

    it('should include presigned download URL when requested and status is completed', async () => {
      const completedAttachment = { ...mockAttachment, status: 'completed' };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(completedAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getPresignedUrl = jest.fn().mockResolvedValue('https://s3.example.com/download-url');

      const result = await service.getAttachment(mockUserId, mockAttachmentId, true);

      expect(result.download_url).toBe('https://s3.example.com/download-url');
      expect(result.download_expires_in).toBe(3600);
      expect(s3Service.getPresignedUrl).toHaveBeenCalledWith(completedAttachment.s3Key, 3600);
    });

    it('should not include download URL if status is pending even when requested', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      const result = await service.getAttachment(mockUserId, mockAttachmentId, true);

      expect(result.download_url).toBeUndefined();
      expect(s3Service.getPresignedUrl).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if attachment does not exist', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(null);

      await expect(service.getAttachment(mockUserId, mockAttachmentId, false)).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if user does not have access', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue({
        ...mockProject,
        ownerId: 'different-user',
      });

      await expect(service.getAttachment(mockUserId, mockAttachmentId, false)).rejects.toThrow(ForbiddenException);
    });

    it('should throw BadRequestException if attachment has no research project', async () => {
      const attachmentWithoutProject = { ...mockAttachment, researchProjectId: null };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(attachmentWithoutProject);

      await expect(service.getAttachment(mockUserId, mockAttachmentId, false)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should handle download URL generation failure gracefully', async () => {
      const completedAttachment = { ...mockAttachment, status: 'completed' };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(completedAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);
      s3Service.getPresignedUrl = jest.fn().mockRejectedValue(new Error('S3 error'));

      const result = await service.getAttachment(mockUserId, mockAttachmentId, true);

      // Should still return metadata even if URL generation fails
      expect(result.attachment_id).toBe(mockAttachmentId);
      expect(result.download_url).toBeUndefined();
    });

    it('should convert BigInt sizeBytes to number', async () => {
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(mockAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      const result = await service.getAttachment(mockUserId, mockAttachmentId, false);

      expect(result.size_bytes).toBe(1024);
      expect(typeof result.size_bytes).toBe('number');
    });

    it('should handle null sizeBytes gracefully', async () => {
      const attachmentWithoutSize = { ...mockAttachment, sizeBytes: null };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(attachmentWithoutSize);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      const result = await service.getAttachment(mockUserId, mockAttachmentId, false);

      expect(result.size_bytes).toBeNull();
    });

    it('should return null created_by for system-generated attachments', async () => {
      const systemAttachment = { ...mockAttachment, uploadedBy: null };
      prismaService.attachment.findUnique = jest.fn().mockResolvedValue(systemAttachment);
      prismaService.researchProject.findUnique = jest.fn().mockResolvedValue(mockProject);

      const result = await service.getAttachment(mockUserId, mockAttachmentId, false);

      expect(result.created_by).toBeNull();
    });
  });
});
