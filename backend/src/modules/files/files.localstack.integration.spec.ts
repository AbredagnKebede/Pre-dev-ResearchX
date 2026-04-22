import { createHash, randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { FilesService } from './files.service';
import { S3Service } from '../../common/s3/s3.service';
import { PrismaService } from '../../common/prisma/prisma.service';

const runLocalstackTests = process.env.RUN_LOCALSTACK_TESTS === 'true';
const describeLocalstack = runLocalstackTests ? describe : describe.skip;

describeLocalstack('FilesService LocalStack integration', () => {
  jest.setTimeout(30000);

  const userId = randomUUID();
  const projectId = randomUUID();
  const bucketName = process.env.S3_BUCKET_NAME || 'researchx-dev-documents';
  const region = process.env.AWS_REGION || 'us-east-1';
  const endpoint = process.env.AWS_ENDPOINT_URL || 'http://localhost:4566';

  const attachmentsStore = new Map<string, any>();
  let filesService: FilesService;

  beforeAll(async () => {
    const s3BootstrapClient = new S3Client({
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

    const s3Service = new S3Service(configService);

    const prismaMock = {
      researchProject: {
        findUnique: jest.fn().mockImplementation(({ where, include }) => {
          if (where.id !== projectId) {
            return null;
          }

          const requestingUserId = include?.teamMembers?.where?.userId;
          return {
            id: projectId,
            ownerId: userId,
            teamMembers: requestingUserId === userId ? [{ userId, status: 'active' }] : [],
          };
        }),
      },
      attachment: {
        create: jest.fn().mockImplementation(({ data }) => {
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
        findUnique: jest.fn().mockImplementation(({ where }) => attachmentsStore.get(where.id) ?? null),
        update: jest.fn().mockImplementation(({ where, data }) => {
          const attachment = attachmentsStore.get(where.id);
          if (!attachment) {
            throw new Error('Attachment not found');
          }

          const updated = {
            ...attachment,
            ...data,
            updatedAt: new Date(),
            checksumSha256: data.checksumSha256 ?? attachment.checksumSha256,
          };
          attachmentsStore.set(where.id, updated);
          return updated;
        }),
        delete: jest.fn().mockImplementation(({ where }) => {
          const attachment = attachmentsStore.get(where.id) ?? null;
          attachmentsStore.delete(where.id);
          return attachment;
        }),
      },
    } as unknown as PrismaService;

    filesService = new FilesService(prismaMock, s3Service);
  });

  afterEach(() => {
    attachmentsStore.clear();
  });

  it('presigns upload, accepts PUT to LocalStack, completes upload with checksum, and returns download metadata', async () => {
    const payload = Buffer.from('integration-test-file-content');
    const checksum = createHash('sha256').update(payload).digest('hex');

    const presign = await filesService.presignUpload(userId, {
      research_project_id: projectId,
      file_name: 'integration.txt',
      content_type: 'text/plain',
      size_bytes: payload.length,
    });

    const uploadResponse = await fetch(presign.upload_url, {
      method: 'PUT',
      headers: presign.upload_headers,
      body: payload,
    });
    expect(uploadResponse.ok).toBe(true);

    const complete = await filesService.completeUpload(userId, {
      attachment_id: presign.attachment_id,
      checksum,
    });
    expect(complete.status).toBe('completed');

    const metadata = await filesService.getAttachment(userId, presign.attachment_id, true);
    expect(metadata.status).toBe('completed');
    expect(metadata.checksum).toBe(checksum);
    expect(metadata.download_url).toContain('X-Amz-Signature');
    expect(metadata.size_bytes).toBe(payload.length);
  });
});
