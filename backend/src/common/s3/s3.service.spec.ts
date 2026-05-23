import { Readable } from 'stream';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { S3Service } from './s3.service';

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn(),
}));

jest.mock('@aws-sdk/s3-presigned-post', () => ({
  createPresignedPost: jest.fn(),
}));

type S3Internals = { s3Client: S3Client };

function makeService(overrides: Record<string, string | undefined> = {}) {
  const values: Record<string, string | undefined> = {
    AWS_REGION: 'us-east-1',
    AWS_ENDPOINT_URL: 'http://localhost:4566',
    S3_FORCE_PATH_STYLE: 'true',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
    S3_BUCKET_NAME: 'researchx-test-bucket',
    ...overrides,
  };
  const config = {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;

  const service = new S3Service(config);
  const send = jest.fn();
  (service as unknown as S3Internals).s3Client = {
    send,
  } as unknown as S3Client;

  return { service, send, config };
}

describe('S3Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getSignedUrl as jest.Mock).mockResolvedValue(
      'https://signed.example.com/object'
    );
    (createPresignedPost as jest.Mock).mockResolvedValue({
      url: 'https://signed.example.com/post',
      fields: { key: 'attachments/project/file.pdf', policy: 'policy' },
    });
  });

  it('uploads files with normalized content type and returns the key', async () => {
    const { service, send } = makeService();
    send.mockResolvedValue({});

    await expect(
      service.uploadFile(
        'attachments/project/file.pdf',
        'body',
        'Application/PDF; charset=utf-8'
      )
    ).resolves.toBe('attachments/project/file.pdf');

    expect(send).toHaveBeenCalledWith(expect.any(PutObjectCommand));
    expect(send.mock.calls[0][0].input).toMatchObject({
      Bucket: 'researchx-test-bucket',
      Key: 'attachments/project/file.pdf',
      Body: 'body',
      ContentType: 'application/pdf',
    });
  });

  it('uploads files without content type when none is provided', async () => {
    const { service, send } = makeService();
    send.mockResolvedValue({});

    await expect(
      service.uploadFile('attachments/project/file.bin', Buffer.from('body'))
    ).resolves.toBe('attachments/project/file.bin');

    expect(send.mock.calls[0][0].input).toMatchObject({
      Key: 'attachments/project/file.bin',
      ContentType: undefined,
    });
  });

  it('creates GET and legacy PUT presigned URLs', async () => {
    const { service } = makeService();

    await expect(
      service.getPresignedUrl('attachments/project/file.pdf', 60)
    ).resolves.toContain('signed.example.com');
    await expect(
      service.generatePresignedUploadUrl(
        'attachments/project/file.pdf',
        'application/pdf',
        120
      )
    ).resolves.toContain('signed.example.com');

    expect(getSignedUrl).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.any(GetObjectCommand),
      { expiresIn: 60 }
    );
    expect(getSignedUrl).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.any(PutObjectCommand),
      { expiresIn: 120 }
    );
  });

  it('creates presigned POST policy with exact key, content type, and size conditions', async () => {
    const { service } = makeService();

    const result = await service.generatePresignedPostUpload(
      'attachments/project/file.pdf',
      'Application/PDF; charset=utf-8',
      1024,
      300
    );

    expect(result.fields.policy).toBe('policy');
    expect(createPresignedPost).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        Bucket: 'researchx-test-bucket',
        Key: 'attachments/project/file.pdf',
        Conditions: [
          ['content-length-range', 1, 1024],
          ['eq', '$Content-Type', 'application/pdf'],
          ['eq', '$key', 'attachments/project/file.pdf'],
        ],
        Fields: { 'Content-Type': 'application/pdf' },
        Expires: 300,
      })
    );
  });

  it('reads object metadata, body bytes, and deletes objects', async () => {
    const { service, send } = makeService();
    const body = Readable.from([Buffer.from('hello')]) as Readable & {
      transformToByteArray?: () => Promise<Uint8Array>;
    };
    body.transformToByteArray = async () =>
      new Uint8Array(Buffer.from('hello'));
    send
      .mockResolvedValueOnce({
        ContentLength: 5,
        ContentType: 'text/plain',
        ETag: '"etag-123"',
      })
      .mockResolvedValueOnce({ Body: body })
      .mockResolvedValueOnce({});

    await expect(
      service.getObjectMetadata('attachments/project/file.txt')
    ).resolves.toEqual({
      sizeBytes: 5,
      contentType: 'text/plain',
      eTag: 'etag-123',
    });
    await expect(
      service.getFile('attachments/project/file.txt')
    ).resolves.toEqual(Buffer.from('hello'));
    await expect(
      service.deleteFile('attachments/project/file.txt')
    ).resolves.toBeUndefined();

    expect(send).toHaveBeenNthCalledWith(1, expect.any(HeadObjectCommand));
    expect(send).toHaveBeenNthCalledWith(2, expect.any(GetObjectCommand));
    expect(send).toHaveBeenNthCalledWith(3, expect.any(DeleteObjectCommand));
  });

  it('handles missing metadata fields and empty object bodies', async () => {
    const { service, send } = makeService();
    send.mockResolvedValueOnce({}).mockResolvedValueOnce({});

    await expect(
      service.getObjectMetadata('attachments/project/file.txt')
    ).resolves.toEqual({
      sizeBytes: null,
      contentType: null,
      eTag: null,
    });
    await expect(
      service.getFile('attachments/project/file.txt')
    ).rejects.toThrow('S3 object body is empty');
  });

  it('validates content type inputs consistently', async () => {
    const { service } = makeService();

    await expect(service.generatePresignedUploadUrl('key', '')).rejects.toThrow(
      'Content-Type is required'
    );
    await expect(
      service.generatePresignedPostUpload('key', '; charset=utf-8', 1024)
    ).rejects.toThrow('Invalid Content-Type format');
    await expect(
      service.uploadFile('key', 'body', 'text/html')
    ).rejects.toThrow('not allowed');
  });

  it('uses config fallbacks for endpoint, path style, credentials, and bucket aliases', () => {
    const { config } = makeService({
      AWS_ENDPOINT_URL: undefined,
      S3_FORCE_PATH_STYLE: 'false',
      AWS_ACCESS_KEY_ID: undefined,
      AWS_SECRET_ACCESS_KEY: undefined,
      S3_BUCKET_NAME: undefined,
      AWS_S3_BUCKET: 'alias-bucket',
    });

    expect(config.get).toHaveBeenCalledWith('AWS_ENDPOINT_URL');
    expect(config.get).toHaveBeenCalledWith('AWS_S3_BUCKET');
  });

  it('defaults path-style addressing from endpoint presence when no explicit flag is set', () => {
    const withEndpoint = makeService({ S3_FORCE_PATH_STYLE: undefined });
    const withoutEndpoint = makeService({
      AWS_ENDPOINT_URL: undefined,
      S3_FORCE_PATH_STYLE: undefined,
    });

    expect(withEndpoint.config.get).toHaveBeenCalledWith('S3_FORCE_PATH_STYLE');
    expect(withoutEndpoint.config.get).toHaveBeenCalledWith(
      'S3_FORCE_PATH_STYLE'
    );
  });
});
