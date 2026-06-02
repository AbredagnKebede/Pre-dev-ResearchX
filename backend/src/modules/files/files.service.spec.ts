import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { FilesService } from './files.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { S3Service } from '../../common/s3/s3.service';
import { RedisService } from '../../common/redis/redis.service';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';
import { PresignUploadRequestDto } from './dto/presign-upload-request.dto';
import { CompleteUploadRequestDto } from './dto/complete-upload-request.dto';

describe('FilesService', () => {
  let service: FilesService;
  let prismaService: {
    attachment: {
      create: jest.Mock;
      findUnique: jest.Mock;
      updateMany: jest.Mock;
      delete: jest.Mock;
      count: jest.Mock;
    };
  };
  let s3Service: {
    generatePresignedPostUpload: jest.Mock;
    getPresignedUrl: jest.Mock;
    getObjectMetadata: jest.Mock;
    getFile: jest.Mock;
  };
  let accessService: {
    assertCanUploadAttachment: jest.Mock;
    assertCanReadAttachment: jest.Mock;
    assertCanDownloadAttachment: jest.Mock;
  };
  let redisService: { checkRateLimit: jest.Mock; getClient: jest.Mock };
  let redisClient: { set: jest.Mock; eval: jest.Mock };

  const mockUserId = 'user-123';
  const mockProjectId = 'project-123';
  const mockAttachmentId = 'attachment-123';
  const createdAt = new Date('2026-05-18T00:00:00.000Z');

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
    createdAt,
    updatedAt: createdAt,
  };

  beforeEach(async () => {
    prismaService = {
      attachment: {
        create: jest.fn().mockResolvedValue(mockAttachment),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        delete: jest.fn().mockResolvedValue(mockAttachment),
        count: jest.fn().mockResolvedValue(0),
      },
    };

    s3Service = {
      generatePresignedPostUpload: jest.fn().mockResolvedValue({
        url: 'https://s3.example.com/upload',
        fields: {
          key: mockAttachment.s3Key,
          'Content-Type': 'application/pdf',
          policy: 'policy',
        },
      }),
      getPresignedUrl: jest.fn(),
      getObjectMetadata: jest.fn().mockResolvedValue({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: mockAttachment.contentType,
        eTag: 'etag-123',
      }),
      getFile: jest.fn(),
    };

    accessService = {
      assertCanUploadAttachment: jest
        .fn()
        .mockResolvedValue({ role: 'editor' }),
      assertCanReadAttachment: jest.fn().mockResolvedValue({ role: 'viewer' }),
      assertCanDownloadAttachment: jest
        .fn()
        .mockResolvedValue({ role: 'viewer' }),
    };

    redisClient = {
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
    };
    redisService = {
      checkRateLimit: jest.fn().mockResolvedValue(false),
      getClient: jest.fn(() => redisClient),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FilesService,
        { provide: PrismaService, useValue: prismaService },
        { provide: S3Service, useValue: s3Service },
        { provide: ResearchProjectAccessService, useValue: accessService },
        { provide: RedisService, useValue: redisService },
      ],
    }).compile();

    service = module.get<FilesService>(FilesService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('presignUpload', () => {
    const validDto: PresignUploadRequestDto = {
      research_project_id: mockProjectId,
      file_name: ' test.pdf ',
      content_type: 'Application/PDF; charset=utf-8',
      size_bytes: 1024,
    };

    it('creates a pending attachment and returns presigned POST fields', async () => {
      const result = await service.presignUpload(mockUserId, validDto);

      expect(redisService.checkRateLimit).toHaveBeenCalledWith(
        'files:presign:user-123',
        20,
        60
      );
      expect(redisClient.set).toHaveBeenCalledWith(
        'files:pending-cap:project-123:user-123',
        expect.any(String),
        'EX',
        10,
        'NX'
      );
      expect(redisClient.eval).toHaveBeenCalled();
      expect(accessService.assertCanUploadAttachment).toHaveBeenCalledWith(
        mockProjectId,
        mockUserId
      );
      expect(prismaService.attachment.count).toHaveBeenCalledTimes(2);
      expect(prismaService.attachment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            researchProjectId: mockProjectId,
            uploadedBy: mockUserId,
            kind: 'user_upload',
            status: 'pending',
            fileName: 'test.pdf',
            contentType: 'application/pdf',
            sizeBytes: BigInt(1024),
            s3Key: expect.stringMatching(/^attachments\/project-123\/.+\.pdf$/),
          }),
        })
      );
      expect(s3Service.generatePresignedPostUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^attachments\/project-123\/.+\.pdf$/),
        'application/pdf',
        20 * 1024 * 1024,
        900
      );
      expect(result).toMatchObject({
        attachment_id: mockAttachmentId,
        upload_method: 'POST',
        upload_url: 'https://s3.example.com/upload',
        upload_fields: expect.objectContaining({ policy: 'policy' }),
        expires_in: 900,
      });
    });

    it('denies roles without attachment upload capability before writing metadata', async () => {
      accessService.assertCanUploadAttachment.mockRejectedValue(
        new ForbiddenException('denied')
      );

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        ForbiddenException
      );
      expect(prismaService.attachment.create).not.toHaveBeenCalled();
    });

    it('returns 429 when presign rate limit is exceeded', async () => {
      redisService.checkRateLimit.mockResolvedValue(true);

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        HttpException
      );
      await expect(
        service.presignUpload(mockUserId, validDto)
      ).rejects.toMatchObject({
        status: 429,
      });
      expect(accessService.assertCanUploadAttachment).not.toHaveBeenCalled();
    });

    it('fails closed when the rate limiter is unavailable', async () => {
      redisService.checkRateLimit.mockRejectedValue(new Error('Redis down'));

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        ServiceUnavailableException
      );
      expect(prismaService.attachment.create).not.toHaveBeenCalled();

      redisService.checkRateLimit.mockRejectedValueOnce('Redis down');
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        ServiceUnavailableException
      );
    });

    it('serializes pending cap checks with a Redis lock', async () => {
      redisClient.set.mockResolvedValueOnce(null);
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        ConflictException
      );
      expect(prismaService.attachment.create).not.toHaveBeenCalled();

      redisClient.set.mockRejectedValueOnce(new Error('Redis lock failed'));
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        ServiceUnavailableException
      );

      redisClient.eval.mockRejectedValueOnce(new Error('Redis release failed'));
      await expect(
        service.presignUpload(mockUserId, validDto)
      ).resolves.toMatchObject({
        upload_method: 'POST',
      });
    });

    it('stringifies non-Error reasons when the cap lock acquire or release fails', async () => {
      // Acquire rejects with a non-Error value -> ServiceUnavailable, logged via String(error).
      redisClient.set.mockRejectedValueOnce('redis-acquire-down');
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        ServiceUnavailableException
      );

      // Release rejects with a non-Error value -> swallowed, presign still succeeds.
      redisClient.eval.mockRejectedValueOnce('redis-release-down');
      await expect(
        service.presignUpload(mockUserId, validDto)
      ).resolves.toMatchObject({ upload_method: 'POST' });
    });

    it('blocks users and projects with too many pending uploads', async () => {
      prismaService.attachment.count
        .mockResolvedValueOnce(25)
        .mockResolvedValueOnce(0);

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        ConflictException
      );
      expect(prismaService.attachment.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            createdAt: { gt: expect.any(Date) },
          }),
        })
      );

      prismaService.attachment.count
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(100);
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        ConflictException
      );
      expect(prismaService.attachment.create).not.toHaveBeenCalled();
    });

    it('rejects oversized files and active content types', async () => {
      await expect(
        service.presignUpload(mockUserId, {
          ...validDto,
          size_bytes: 21 * 1024 * 1024,
        })
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.presignUpload(mockUserId, {
          ...validDto,
          content_type: 'text/html',
        })
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.presignUpload(mockUserId, {
          ...validDto,
          content_type: 'image/svg+xml',
        })
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.presignUpload(mockUserId, { ...validDto, content_type: '' })
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.presignUpload(mockUserId, {
          ...validDto,
          content_type: '; charset=utf-8',
        })
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects whitespace-only filenames', async () => {
      await expect(
        service.presignUpload(mockUserId, { ...validDto, file_name: '   ' })
      ).rejects.toThrow(BadRequestException);
    });

    it('maps unexpected database and S3 presign failures to 500-class errors', async () => {
      prismaService.attachment.create.mockRejectedValueOnce(
        new Error('DB unavailable')
      );
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        InternalServerErrorException
      );

      prismaService.attachment.create.mockRejectedValueOnce('DB unavailable');
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        InternalServerErrorException
      );

      prismaService.attachment.create.mockResolvedValue(mockAttachment);
      s3Service.generatePresignedPostUpload.mockRejectedValueOnce(
        new Error('S3 unavailable')
      );
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        InternalServerErrorException
      );
      expect(prismaService.attachment.delete).toHaveBeenCalledWith({
        where: { id: mockAttachmentId },
      });

      s3Service.generatePresignedPostUpload.mockRejectedValueOnce(
        'S3 unavailable'
      );
      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        InternalServerErrorException
      );
    });

    it('maps S3 content-type validation failures to 400 and tolerates cleanup delete failure', async () => {
      s3Service.generatePresignedPostUpload.mockRejectedValueOnce(
        new Error('Content-Type is not allowed')
      );
      prismaService.attachment.delete.mockRejectedValueOnce(
        new Error('delete failed')
      );

      await expect(service.presignUpload(mockUserId, validDto)).rejects.toThrow(
        BadRequestException
      );
      expect(prismaService.attachment.delete).toHaveBeenCalledWith({
        where: { id: mockAttachmentId },
      });
    });

    it('strips unsafe file extensions from generated object keys', async () => {
      await service.presignUpload(mockUserId, {
        ...validDto,
        file_name: 'invoice.pdf%0a',
      });

      expect(prismaService.attachment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            s3Key: expect.stringMatching(/^attachments\/project-123\/[^/.]+$/),
          }),
        })
      );
    });
  });

  describe('completeUpload', () => {
    const checksumPayload = Buffer.from('checksum-verification-content');
    const validChecksum = createHash('sha256')
      .update(checksumPayload)
      .digest('hex');

    const validDto: CompleteUploadRequestDto = {
      attachment_id: mockAttachmentId,
      checksum: validChecksum,
    };

    beforeEach(() => {
      prismaService.attachment.findUnique.mockResolvedValue(mockAttachment);
      s3Service.getFile.mockResolvedValue(checksumPayload);
    });

    it('conditionally transitions pending attachments to completed', async () => {
      const result = await service.completeUpload(mockUserId, validDto);

      expect(accessService.assertCanUploadAttachment).toHaveBeenCalledWith(
        mockProjectId,
        mockUserId
      );
      expect(prismaService.attachment.updateMany).toHaveBeenCalledWith({
        where: { id: mockAttachmentId, status: 'pending' },
        data: { status: 'completed', checksumSha256: validChecksum },
      });
      expect(result).toEqual({
        attachment_id: mockAttachmentId,
        status: 'completed',
      });
    });

    it('does not read object bytes when checksum is omitted', async () => {
      const result = await service.completeUpload(mockUserId, {
        attachment_id: mockAttachmentId,
      });

      expect(result.status).toBe('completed');
      expect(s3Service.getFile).not.toHaveBeenCalled();
      expect(prismaService.attachment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: 'completed' } })
      );
    });

    it('is idempotent for already completed attachments', async () => {
      prismaService.attachment.findUnique.mockResolvedValue({
        ...mockAttachment,
        status: 'completed',
      });

      const result = await service.completeUpload(mockUserId, validDto);

      expect(result.status).toBe('completed');
      expect(s3Service.getObjectMetadata).not.toHaveBeenCalled();
      expect(prismaService.attachment.updateMany).not.toHaveBeenCalled();
    });

    it('returns not found or forbidden before object validation', async () => {
      prismaService.attachment.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(NotFoundException);

      prismaService.attachment.findUnique.mockResolvedValueOnce(mockAttachment);
      accessService.assertCanUploadAttachment.mockRejectedValueOnce(
        new ForbiddenException('denied')
      );
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(ForbiddenException);
      expect(s3Service.getObjectMetadata).not.toHaveBeenCalled();
    });

    it('maps attachment lookup and transition database failures to 500-class errors', async () => {
      prismaService.attachment.findUnique.mockRejectedValueOnce(
        new Error('DB read failed')
      );
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(InternalServerErrorException);

      prismaService.attachment.findUnique.mockRejectedValueOnce(
        'DB read failed'
      );
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(InternalServerErrorException);

      prismaService.attachment.findUnique.mockResolvedValueOnce(mockAttachment);
      prismaService.attachment.updateMany.mockRejectedValueOnce(
        new Error('DB write failed')
      );
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(InternalServerErrorException);

      prismaService.attachment.findUnique.mockResolvedValueOnce(mockAttachment);
      prismaService.attachment.updateMany.mockRejectedValueOnce(
        'DB write failed'
      );
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('rejects failed, unknown, and projectless attachment states', async () => {
      prismaService.attachment.findUnique.mockResolvedValueOnce({
        ...mockAttachment,
        status: 'failed',
      });
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(ConflictException);

      prismaService.attachment.findUnique.mockResolvedValueOnce({
        ...mockAttachment,
        status: 'processing',
      });
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(ConflictException);

      prismaService.attachment.findUnique.mockResolvedValueOnce({
        ...mockAttachment,
        researchProjectId: null,
      });
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(BadRequestException);
    });

    it('maps missing objects to 400 and storage outages to 500', async () => {
      s3Service.getObjectMetadata.mockRejectedValueOnce({
        name: 'NotFound',
        $metadata: { httpStatusCode: 404 },
      });
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(BadRequestException);

      s3Service.getObjectMetadata.mockRejectedValueOnce(new Error('S3 outage'));
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(InternalServerErrorException);

      s3Service.getObjectMetadata.mockRejectedValueOnce('S3 outage');
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('rejects mismatched, oversized, and unsafe uploaded metadata', async () => {
      s3Service.getObjectMetadata.mockResolvedValueOnce({
        sizeBytes: 999999,
        contentType: mockAttachment.contentType,
        eTag: 'etag-123',
      });
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(BadRequestException);

      s3Service.getObjectMetadata.mockResolvedValueOnce({
        sizeBytes: 21 * 1024 * 1024,
        contentType: mockAttachment.contentType,
        eTag: 'etag-123',
      });
      await expect(
        service.completeUpload(mockUserId, {
          attachment_id: mockAttachmentId,
          checksum: undefined,
        })
      ).rejects.toThrow(BadRequestException);

      s3Service.getObjectMetadata.mockResolvedValueOnce({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: 'text/plain',
        eTag: 'etag-123',
      });
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(BadRequestException);
    });

    it('allows missing stored or object content types without false mismatches', async () => {
      prismaService.attachment.findUnique.mockResolvedValueOnce({
        ...mockAttachment,
        contentType: null,
      });
      s3Service.getObjectMetadata.mockResolvedValueOnce({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: null,
        eTag: 'etag-123',
      });

      await expect(
        service.completeUpload(mockUserId, { attachment_id: mockAttachmentId })
      ).resolves.toEqual({
        attachment_id: mockAttachmentId,
        status: 'completed',
      });

      prismaService.attachment.findUnique.mockResolvedValueOnce({
        ...mockAttachment,
        contentType: ' ; charset=utf-8',
      });
      s3Service.getObjectMetadata.mockResolvedValueOnce({
        sizeBytes: Number(mockAttachment.sizeBytes),
        contentType: ' ; charset=utf-8',
        eTag: 'etag-123',
      });
      await expect(
        service.completeUpload(mockUserId, { attachment_id: mockAttachmentId })
      ).resolves.toEqual({
        attachment_id: mockAttachmentId,
        status: 'completed',
      });
    });

    it('validates checksum format and checksum content', async () => {
      await expect(
        service.completeUpload(mockUserId, {
          attachment_id: mockAttachmentId,
          checksum: 'abc123',
        })
      ).rejects.toThrow(BadRequestException);

      const wrongChecksum = createHash('sha256')
        .update('different-content')
        .digest('hex');
      await expect(
        service.completeUpload(mockUserId, {
          attachment_id: mockAttachmentId,
          checksum: wrongChecksum,
        })
      ).rejects.toThrow(BadRequestException);

      s3Service.getFile.mockRejectedValueOnce(new Error('S3 body unavailable'));
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(InternalServerErrorException);

      s3Service.getFile.mockRejectedValueOnce('S3 body unavailable');
      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('handles concurrent completion races deterministically', async () => {
      prismaService.attachment.updateMany.mockResolvedValueOnce({ count: 0 });
      prismaService.attachment.findUnique
        .mockResolvedValueOnce(mockAttachment)
        .mockResolvedValueOnce({ status: 'completed' });

      await expect(
        service.completeUpload(mockUserId, validDto)
      ).resolves.toEqual({
        attachment_id: mockAttachmentId,
        status: 'completed',
      });

      prismaService.attachment.updateMany.mockResolvedValueOnce({ count: 0 });
      prismaService.attachment.findUnique
        .mockResolvedValueOnce(mockAttachment)
        .mockResolvedValueOnce({ status: 'failed' });

      await expect(
        service.completeUpload(mockUserId, validDto)
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('getAttachment', () => {
    it('returns metadata and checks read capability when no download URL is requested', async () => {
      prismaService.attachment.findUnique.mockResolvedValue({
        ...mockAttachment,
        status: 'completed',
      });

      const result = await service.getAttachment(
        mockUserId,
        mockAttachmentId,
        false
      );

      expect(accessService.assertCanReadAttachment).toHaveBeenCalledWith(
        mockProjectId,
        mockUserId
      );
      expect(accessService.assertCanDownloadAttachment).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        attachment_id: mockAttachmentId,
        status: 'completed',
        size_bytes: 1024,
        created_by: mockUserId,
      });
      expect(s3Service.getPresignedUrl).not.toHaveBeenCalled();
    });

    it('returns a download URL and checks download capability when requested', async () => {
      const completedAttachment = { ...mockAttachment, status: 'completed' };
      prismaService.attachment.findUnique.mockResolvedValue(
        completedAttachment
      );
      s3Service.getPresignedUrl.mockResolvedValue(
        'https://s3.example.com/download'
      );

      const result = await service.getAttachment(
        mockUserId,
        mockAttachmentId,
        true
      );

      expect(accessService.assertCanDownloadAttachment).toHaveBeenCalledWith(
        mockProjectId,
        mockUserId
      );
      expect(result.download_url).toBe('https://s3.example.com/download');
      expect(result.download_expires_in).toBe(3600);
      expect(s3Service.getPresignedUrl).toHaveBeenCalledWith(
        completedAttachment.s3Key,
        3600
      );
    });

    it('does not generate a download URL for pending attachments', async () => {
      prismaService.attachment.findUnique.mockResolvedValue(mockAttachment);

      const result = await service.getAttachment(
        mockUserId,
        mockAttachmentId,
        true
      );

      expect(accessService.assertCanDownloadAttachment).toHaveBeenCalled();
      expect(result.download_url).toBeUndefined();
      expect(s3Service.getPresignedUrl).not.toHaveBeenCalled();
    });

    it('surfaces not found, forbidden, projectless, and storage signing failures', async () => {
      prismaService.attachment.findUnique.mockRejectedValueOnce(
        new Error('DB read failed')
      );
      await expect(
        service.getAttachment(mockUserId, mockAttachmentId, false)
      ).rejects.toThrow(InternalServerErrorException);

      prismaService.attachment.findUnique.mockRejectedValueOnce(
        'DB read failed'
      );
      await expect(
        service.getAttachment(mockUserId, mockAttachmentId, false)
      ).rejects.toThrow(InternalServerErrorException);

      prismaService.attachment.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.getAttachment(mockUserId, mockAttachmentId, false)
      ).rejects.toThrow(NotFoundException);

      prismaService.attachment.findUnique.mockResolvedValueOnce(mockAttachment);
      accessService.assertCanReadAttachment.mockRejectedValueOnce(
        new ForbiddenException('denied')
      );
      await expect(
        service.getAttachment(mockUserId, mockAttachmentId, false)
      ).rejects.toThrow(ForbiddenException);

      prismaService.attachment.findUnique.mockResolvedValueOnce({
        ...mockAttachment,
        researchProjectId: null,
      });
      await expect(
        service.getAttachment(mockUserId, mockAttachmentId, false)
      ).rejects.toThrow(BadRequestException);

      prismaService.attachment.findUnique.mockResolvedValueOnce({
        ...mockAttachment,
        status: 'completed',
      });
      s3Service.getPresignedUrl.mockRejectedValueOnce(
        new Error('S3 signing failed')
      );
      await expect(
        service.getAttachment(mockUserId, mockAttachmentId, true)
      ).rejects.toThrow(InternalServerErrorException);

      prismaService.attachment.findUnique.mockResolvedValueOnce({
        ...mockAttachment,
        status: 'completed',
      });
      s3Service.getPresignedUrl.mockRejectedValueOnce('S3 signing failed');
      await expect(
        service.getAttachment(mockUserId, mockAttachmentId, true)
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('handles nullable size and system-created attachments', async () => {
      prismaService.attachment.findUnique.mockResolvedValue({
        ...mockAttachment,
        sizeBytes: null,
        uploadedBy: null,
      });

      const result = await service.getAttachment(
        mockUserId,
        mockAttachmentId,
        false
      );

      expect(result.size_bytes).toBeNull();
      expect(result.created_by).toBeNull();
    });
  });
});
