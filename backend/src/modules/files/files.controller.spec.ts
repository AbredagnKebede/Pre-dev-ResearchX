import { HttpStatus } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { PresignUploadRequestDto } from './dto/presign-upload-request.dto';
import { CompleteUploadRequestDto } from './dto/complete-upload-request.dto';

describe('FilesController', () => {
  const mockUserId = 'user-123';
  const mockAttachmentId = 'attachment-123';

  const createController = () => {
    const filesService = {
      presignUpload: jest.fn(),
      completeUpload: jest.fn(),
      getAttachment: jest.fn(),
    };

    return {
      controller: new FilesController(filesService as unknown as FilesService),
      filesService,
    };
  };

  describe('presignUpload', () => {
    it('is configured as HTTP 201 endpoint and proxies request to service', async () => {
      const { controller, filesService } = createController();
      const dto: PresignUploadRequestDto = {
        research_project_id: 'project-123',
        file_name: 'report.pdf',
        content_type: 'application/pdf',
        size_bytes: 1024,
      };

      filesService.presignUpload.mockResolvedValue({
        attachment_id: mockAttachmentId,
        upload_url: 'https://s3.example.com/upload-url',
        upload_headers: { 'Content-Type': 'application/pdf' },
        expires_in: 900,
      });

      const httpCodeMetadata = Reflect.getMetadata(
        HTTP_CODE_METADATA,
        FilesController.prototype.presignUpload,
      );
      expect(httpCodeMetadata).toBe(HttpStatus.CREATED);

      const result = await controller.presignUpload(mockUserId, dto);

      expect(filesService.presignUpload).toHaveBeenCalledWith(mockUserId, dto);
      expect(result).toMatchObject({
        attachment_id: mockAttachmentId,
        expires_in: 900,
      });
    });
  });

  describe('completeUpload', () => {
    it('is configured as HTTP 200 endpoint and proxies request to service', async () => {
      const { controller, filesService } = createController();
      const dto: CompleteUploadRequestDto = {
        attachment_id: mockAttachmentId,
        checksum: 'abc123',
      };

      filesService.completeUpload.mockResolvedValue({
        attachment_id: mockAttachmentId,
        status: 'completed',
      });

      const httpCodeMetadata = Reflect.getMetadata(
        HTTP_CODE_METADATA,
        FilesController.prototype.completeUpload,
      );
      expect(httpCodeMetadata).toBe(HttpStatus.OK);

      const result = await controller.completeUpload(mockUserId, dto);

      expect(filesService.completeUpload).toHaveBeenCalledWith(mockUserId, dto);
      expect(result).toMatchObject({
        attachment_id: mockAttachmentId,
        status: 'completed',
      });
    });
  });

  describe('getAttachment', () => {
    it('passes include_download_url=true as boolean true', async () => {
      const { controller, filesService } = createController();
      filesService.getAttachment.mockResolvedValue({
        attachment_id: mockAttachmentId,
        research_project_id: 'project-123',
        kind: 'user_upload',
        status: 'completed',
        file_name: 'report.pdf',
        content_type: 'application/pdf',
        size_bytes: 1024,
        checksum: null,
        created_by: mockUserId,
        created_at: new Date().toISOString(),
        download_url: 'https://s3.example.com/download-url',
        download_expires_in: 3600,
      });

      await controller.getAttachment(mockUserId, mockAttachmentId, 'true');

      expect(filesService.getAttachment).toHaveBeenCalledWith(mockUserId, mockAttachmentId, true);
    });

    it('passes include_download_url values other than true as false', async () => {
      const { controller, filesService } = createController();
      filesService.getAttachment.mockResolvedValue({
        attachment_id: mockAttachmentId,
        research_project_id: 'project-123',
        kind: 'user_upload',
        status: 'completed',
        file_name: 'report.pdf',
        content_type: 'application/pdf',
        size_bytes: 1024,
        checksum: null,
        created_by: mockUserId,
        created_at: new Date().toISOString(),
      });

      await controller.getAttachment(mockUserId, mockAttachmentId, '1');
      await controller.getAttachment(mockUserId, mockAttachmentId, undefined);

      expect(filesService.getAttachment).toHaveBeenNthCalledWith(1, mockUserId, mockAttachmentId, false);
      expect(filesService.getAttachment).toHaveBeenNthCalledWith(2, mockUserId, mockAttachmentId, false);
    });
  });
});
