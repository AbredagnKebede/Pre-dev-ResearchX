import { createHash, randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import {
  CreateBucketCommand,
  GetBucketCorsCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { FilesService } from './files.service';
import { FilesCleanupService } from './files-cleanup.service';
import { S3Service } from '../../common/s3/s3.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';

const runLocalstackTests = process.env.RUN_LOCALSTACK_TESTS === 'true';
const describeLocalstack = runLocalstackTests ? describe : describe.skip;

describeLocalstack('FilesService LocalStack integration', () => {
  jest.setTimeout(30000);

  const userId = randomUUID();
  const projectId = randomUUID();
  const bucketName = process.env.S3_BUCKET_NAME || 'researchx-dev-documents';
  const region = process.env.AWS_REGION || 'us-east-1';
  const endpoint = process.env.AWS_ENDPOINT_URL || 'http://localhost:4566';

  type AttachmentRow = {
    id: string;
    status: string;
    s3Key: string;
    createdAt: Date;
    [key: string]: unknown;
  };
  const attachmentsStore = new Map<string, AttachmentRow>();
  let filesService: FilesService;
  let cleanupService: FilesCleanupService;
  let s3Service: S3Service;
  let s3BootstrapClient: S3Client;
  let prismaMock: PrismaService;

  beforeAll(async () => {
    s3BootstrapClient = new S3Client({
      region,
      endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'test',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'test',
      },
    });

    await s3BootstrapClient
      .send(new CreateBucketCommand({ Bucket: bucketName }))
      .catch(() => undefined);
    await s3BootstrapClient.send(
      new PutBucketCorsCommand({
        Bucket: bucketName,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: ['http://localhost:5173'],
              AllowedMethods: ['POST', 'GET', 'HEAD'],
              AllowedHeaders: ['*'],
              ExposeHeaders: ['ETag', 'x-amz-request-id', 'x-amz-id-2'],
              MaxAgeSeconds: 3000,
            },
          ],
        },
      })
    );

    const configValues: Record<string, string> = {
      AWS_REGION: region,
      AWS_ENDPOINT_URL: endpoint,
      S3_FORCE_PATH_STYLE: 'true',
      AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID || 'test',
      AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY || 'test',
      S3_BUCKET_NAME: bucketName,
    };

    const configService = {
      get: (key: string) => configValues[key],
    } as ConfigService;

    s3Service = new S3Service(configService);

    prismaMock = {
      attachment: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockImplementation(async ({ where, take }) =>
          Array.from(attachmentsStore.values())
            .filter(
              attachment =>
                attachment.status === where.status &&
                attachment.createdAt <= where.createdAt.lte
            )
            .slice(0, take)
        ),
        create: jest.fn().mockImplementation(async ({ data }) => {
          const attachment = {
            id: randomUUID(),
            researchProjectId: data.researchProjectId,
            uploadedBy: data.uploadedBy,
            kind: data.kind,
            status: data.status,
            fileName: data.fileName,
            contentType: data.contentType,
            sizeBytes: data.sizeBytes,
            checksumSha256: null,
            s3Key: data.s3Key,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          attachmentsStore.set(attachment.id, attachment);
          return attachment;
        }),
        findUnique: jest
          .fn()
          .mockImplementation(
            async ({ where }) => attachmentsStore.get(where.id) ?? null
          ),
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          const attachment = attachmentsStore.get(where.id);
          if (!attachment || attachment.status !== where.status) {
            return { count: 0 };
          }

          const updated = {
            ...attachment,
            ...data,
            updatedAt: new Date(),
            checksumSha256: data.checksumSha256 ?? attachment.checksumSha256,
          };
          attachmentsStore.set(where.id, updated);
          return { count: 1 };
        }),
        delete: jest.fn().mockImplementation(async ({ where }) => {
          const attachment = attachmentsStore.get(where.id) ?? null;
          attachmentsStore.delete(where.id);
          return attachment;
        }),
      },
    } as unknown as PrismaService;

    const accessMock = {
      assertCanUploadAttachment: jest.fn().mockResolvedValue({ role: 'owner' }),
      assertCanReadAttachment: jest.fn().mockResolvedValue({ role: 'owner' }),
      assertCanDownloadAttachment: jest
        .fn()
        .mockResolvedValue({ role: 'owner' }),
    };
    const redisMock = {
      checkRateLimit: jest.fn().mockResolvedValue(false),
      getClient: () => ({
        set: jest.fn().mockResolvedValue('OK'),
        eval: jest.fn().mockResolvedValue(1),
      }),
    };

    filesService = new FilesService(
      prismaMock,
      s3Service,
      accessMock as unknown as ResearchProjectAccessService,
      redisMock as unknown as RedisService
    );
    cleanupService = new FilesCleanupService(
      prismaMock,
      s3Service,
      redisMock as unknown as RedisService
    );
  });

  afterEach(() => {
    attachmentsStore.clear();
  });

  it('presigns upload, accepts POST to LocalStack, completes upload with checksum, and returns download metadata', async () => {
    const payload = Buffer.from('integration-test-file-content');
    const checksum = createHash('sha256').update(payload).digest('hex');

    const presign = await filesService.presignUpload(userId, {
      research_project_id: projectId,
      file_name: 'integration.txt',
      content_type: 'text/plain',
      size_bytes: payload.length,
    });

    const formData = new FormData();
    for (const [key, value] of Object.entries(presign.upload_fields)) {
      formData.append(key, value);
    }
    formData.append(
      'file',
      new Blob([payload], { type: 'text/plain' }),
      'integration.txt'
    );

    const uploadResponse = await fetch(presign.upload_url, {
      method: 'POST',
      body: formData,
    });
    expect(uploadResponse.ok).toBe(true);

    const complete = await filesService.completeUpload(userId, {
      attachment_id: presign.attachment_id,
      checksum,
    });
    expect(complete.status).toBe('completed');

    const metadata = await filesService.getAttachment(
      userId,
      presign.attachment_id,
      true
    );
    expect(metadata.status).toBe('completed');
    expect(metadata.checksum).toBe(checksum);
    expect(metadata.download_url).toContain('X-Amz-Signature');
    expect(metadata.size_bytes).toBe(payload.length);
  });

  it('applies bucket CORS for browser POST uploads', async () => {
    const cors = await s3BootstrapClient.send(
      new GetBucketCorsCommand({ Bucket: bucketName })
    );

    expect(cors.CORSRules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          AllowedMethods: expect.arrayContaining(['POST']),
          AllowedOrigins: expect.arrayContaining(['http://localhost:5173']),
        }),
      ])
    );
  });

  it('deletes stale pending upload objects during cleanup', async () => {
    const payload = Buffer.from('stale-upload-content');
    const presign = await filesService.presignUpload(userId, {
      research_project_id: projectId,
      file_name: 'stale.txt',
      content_type: 'text/plain',
      size_bytes: payload.length,
    });

    const formData = new FormData();
    for (const [key, value] of Object.entries(presign.upload_fields)) {
      formData.append(key, value);
    }
    formData.append(
      'file',
      new Blob([payload], { type: 'text/plain' }),
      'stale.txt'
    );
    await expect(
      fetch(presign.upload_url, { method: 'POST', body: formData })
    ).resolves.toMatchObject({ ok: true });

    const attachment = attachmentsStore.get(presign.attachment_id);
    if (!attachment) {
      throw new Error('expected pending attachment to exist in the mock store');
    }
    attachment.createdAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
    attachmentsStore.set(presign.attachment_id, attachment);

    await expect(cleanupService.cleanupStalePendingUploads()).resolves.toEqual({
      scanned: 1,
      markedFailed: 1,
      s3Deleted: 1,
    });
    await expect(
      s3BootstrapClient.send(
        new HeadObjectCommand({ Bucket: bucketName, Key: attachment.s3Key })
      )
    ).rejects.toBeDefined();
  });
});
