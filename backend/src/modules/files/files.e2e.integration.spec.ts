import { createHash, randomUUID } from 'crypto';
import {
  ExecutionContext,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { S3Service } from '../../common/s3/s3.service';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

const runE2eTests = process.env.RUN_FILES_E2E_TESTS === 'true';
const describeE2e = runE2eTests ? describe : describe.skip;

describeE2e('Files HTTP to DB, Redis, and S3 integration', () => {
  jest.setTimeout(30000);

  const bucketName = process.env.S3_BUCKET_NAME || 'researchx-dev-documents';
  const region = process.env.AWS_REGION || 'us-east-1';
  const endpoint = process.env.AWS_ENDPOINT_URL || 'http://localhost:4566';
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let ownerId: string;
  let viewerId: string;
  let projectId: string;

  beforeAll(async () => {
    process.env.AWS_REGION = region;
    process.env.AWS_ENDPOINT_URL = endpoint;
    process.env.S3_FORCE_PATH_STYLE = 'true';
    process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'test';
    process.env.AWS_SECRET_ACCESS_KEY =
      process.env.AWS_SECRET_ACCESS_KEY || 'test';
    process.env.S3_BUCKET_NAME = bucketName;

    const s3BootstrapClient = new S3Client({
      region,
      endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    });
    await s3BootstrapClient
      .send(new CreateBucketCommand({ Bucket: bucketName }))
      .catch(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      controllers: [FilesController],
      providers: [
        FilesService,
        PrismaService,
        RedisService,
        S3Service,
        ResearchProjectAccessService,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = { id: ownerId };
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

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    await prisma.$queryRaw`SELECT 1`;
    await redis.getClient().ping();
  });

  beforeEach(async () => {
    ownerId = randomUUID();
    viewerId = randomUUID();
    await prisma.user.createMany({
      data: [
        {
          id: ownerId,
          email: `files-owner-${ownerId}@example.com`,
          status: 'active',
        },
        {
          id: viewerId,
          email: `files-viewer-${viewerId}@example.com`,
          status: 'active',
        },
      ],
    });
    const project = await prisma.researchProject.create({
      data: {
        ownerId,
        title: 'Files E2E project',
        description: 'Exercises HTTP, DB, Redis, and S3 together',
        targetLocations: [],
        constraints: [],
        status: 'completed',
        teamMembers: {
          create: [{ userId: viewerId, role: 'viewer', status: 'active' }],
        },
      },
    });
    projectId = project.id;
  });

  afterEach(async () => {
    if (ownerId) {
      await redis.del(`files:presign:${ownerId}`).catch(() => undefined);
      await prisma.user.deleteMany({
        where: { id: { in: [ownerId, viewerId] } },
      });
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('presigns, uploads to S3, completes, and retrieves metadata over HTTP using real dependencies', async () => {
    const payload = Buffer.from('real-boundary-file-content');
    const checksum = createHash('sha256').update(payload).digest('hex');

    const presignResponse = await request(app.getHttpServer())
      .post('/api/v1/files/presign-upload')
      .send({
        research_project_id: projectId,
        file_name: 'boundary.txt',
        content_type: 'text/plain',
        size_bytes: payload.length,
      })
      .expect(201);

    expect(presignResponse.body).toMatchObject({
      attachment_id: expect.any(String),
      upload_method: 'POST',
      upload_url: expect.any(String),
      upload_fields: expect.objectContaining({
        key: expect.stringMatching(new RegExp(`^attachments/${projectId}/`)),
      }),
    });
    await expect(redis.get(`files:presign:${ownerId}`)).resolves.toBe('1');

    const formData = new FormData();
    for (const [key, value] of Object.entries(
      presignResponse.body.upload_fields
    )) {
      formData.append(key, value as string);
    }
    formData.append(
      'file',
      new Blob([payload], { type: 'text/plain' }),
      'boundary.txt'
    );

    await expect(
      fetch(presignResponse.body.upload_url, { method: 'POST', body: formData })
    ).resolves.toMatchObject({ ok: true });

    await request(app.getHttpServer())
      .post('/api/v1/files/complete-upload')
      .send({
        attachment_id: presignResponse.body.attachment_id,
        checksum,
      })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual({
          attachment_id: presignResponse.body.attachment_id,
          status: 'completed',
        });
      });

    await request(app.getHttpServer())
      .get(`/api/v1/files/${presignResponse.body.attachment_id}`)
      .query({ include_download_url: 'true' })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          attachment_id: presignResponse.body.attachment_id,
          research_project_id: projectId,
          status: 'completed',
          checksum,
          size_bytes: payload.length,
          download_url: expect.stringContaining('X-Amz-Signature'),
        });
      });
  });
});
