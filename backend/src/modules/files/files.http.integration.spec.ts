import {
  ExecutionContext,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

describe('FilesController HTTP integration', () => {
  let app: INestApplication;
  let filesService: {
    presignUpload: jest.Mock;
    completeUpload: jest.Mock;
    getAttachment: jest.Mock;
  };
  const userId = '11111111-1111-4111-8111-111111111111';
  const projectId = '22222222-2222-4222-8222-222222222222';
  const attachmentId = '33333333-3333-4333-8333-333333333333';

  beforeEach(async () => {
    filesService = {
      presignUpload: jest.fn().mockResolvedValue({
        attachment_id: attachmentId,
        upload_method: 'POST',
        upload_url: 'https://s3.example.com/upload',
        upload_fields: {
          key: 'attachments/project/file.pdf',
          policy: 'policy',
        },
        expires_in: 900,
      }),
      completeUpload: jest.fn().mockResolvedValue({
        attachment_id: attachmentId,
        status: 'completed',
      }),
      getAttachment: jest.fn().mockResolvedValue({
        attachment_id: attachmentId,
        research_project_id: projectId,
        kind: 'user_upload',
        status: 'completed',
        file_name: 'report.pdf',
        content_type: 'application/pdf',
        size_bytes: 1024,
        checksum: null,
        created_by: userId,
        created_at: '2026-05-18T00:00:00.000Z',
        download_url: 'https://s3.example.com/download',
        download_expires_in: 3600,
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [FilesController],
      providers: [{ provide: FilesService, useValue: filesService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = { id: userId };
          return true;
        },
      })
      .compile();

    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      })
    );
    app.setGlobalPrefix('/api/v1');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('POST /api/v1/files/presign-upload validates and transforms the request body', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/files/presign-upload')
      .send({
        research_project_id: projectId,
        file_name: ' report.pdf ',
        content_type: 'Application/PDF; charset=utf-8',
        size_bytes: 1024,
      })
      .expect(201);

    expect(response.body).toMatchObject({
      attachment_id: attachmentId,
      upload_method: 'POST',
      upload_fields: { policy: 'policy' },
    });
    expect(filesService.presignUpload).toHaveBeenCalledWith(userId, {
      research_project_id: projectId,
      file_name: 'report.pdf',
      content_type: 'application/pdf',
      size_bytes: 1024,
    });
  });

  it('rejects invalid presign and completion DTOs before service execution', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/files/presign-upload')
      .send({
        research_project_id: projectId,
        file_name: '',
        content_type: 'application/pdf',
        size_bytes: 1024,
        extra: 'not allowed',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/files/complete-upload')
      .send({
        attachment_id: attachmentId,
        checksum: 'not-a-sha',
      })
      .expect(400);

    expect(filesService.presignUpload).not.toHaveBeenCalled();
    expect(filesService.completeUpload).not.toHaveBeenCalled();
  });

  it('POST /api/v1/files/complete-upload returns the service completion response', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/files/complete-upload')
      .send({
        attachment_id: attachmentId,
        checksum:
          'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual({
          attachment_id: attachmentId,
          status: 'completed',
        });
      });
  });

  it('GET /api/v1/files/:attachmentId validates UUID params and parses download query', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/files/not-a-uuid')
      .expect(400);

    await request(app.getHttpServer())
      .get(`/api/v1/files/${attachmentId}`)
      .query({ include_download_url: 'true' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.download_url).toContain('s3.example.com');
      });

    expect(filesService.getAttachment).toHaveBeenCalledWith(
      userId,
      attachmentId,
      true
    );
  });
});
