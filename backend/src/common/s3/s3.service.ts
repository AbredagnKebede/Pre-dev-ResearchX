import { Injectable, Logger } from '@nestjs/common';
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

@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private readonly s3Client: S3Client;
  private readonly bucketName: string;
  private readonly allowedContentTypes: Set<string>;

  constructor(private configService: ConfigService) {
    const endpoint = this.configService.get<string>('AWS_ENDPOINT_URL')?.trim();
    const region = this.configService.get<string>('AWS_REGION') || 'us-east-1';
    const forcePathStyle = this.parseBoolean(
      this.configService.get<string>('S3_FORCE_PATH_STYLE'),
      Boolean(endpoint)
    );

    const accessKeyId = this.configService
      .get<string>('AWS_ACCESS_KEY_ID')
      ?.trim();
    const secretAccessKey = this.configService
      .get<string>('AWS_SECRET_ACCESS_KEY')
      ?.trim();
    const shouldInjectCredentials =
      Boolean(endpoint) || (Boolean(accessKeyId) && Boolean(secretAccessKey));

    this.s3Client = new S3Client({
      region,
      endpoint: endpoint || undefined,
      forcePathStyle,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: shouldInjectCredentials
        ? {
            accessKeyId: accessKeyId || 'test',
            secretAccessKey: secretAccessKey || 'test',
          }
        : undefined,
    });

    this.bucketName =
      this.configService.get<string>('S3_BUCKET_NAME') ||
      this.configService.get<string>('AWS_S3_BUCKET') ||
      this.configService.get<string>('S3_BUCKET') ||
      this.configService.get<string>('BUCKET_NAME') ||
      'researchx-dev-documents';

    this.allowedContentTypes = new Set([
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain',
      'text/markdown',
      'application/json',
      'application/xml',
      'text/csv',
    ]);

    this.logger.log(
      `S3 service initialized. bucket=${this.bucketName}, region=${region}, endpoint=${
        endpoint || 'aws-default'
      }, forcePathStyle=${String(forcePathStyle)}`
    );
  }

  async uploadFile(
    key: string,
    body: Buffer | string,
    contentType?: string
  ): Promise<string> {
    const normalizedContentType = contentType
      ? this.validateContentType(contentType)
      : undefined;

    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: body,
        ContentType: normalizedContentType,
      })
    );

    return key;
  }

  async getPresignedUrl(
    key: string,
    expiresIn: number = 3600
  ): Promise<string> {
    return await getSignedUrl(
      this.s3Client,
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
      { expiresIn }
    );
  }

  async getObjectMetadata(key: string): Promise<{
    sizeBytes: number | null;
    contentType: string | null;
    eTag: string | null;
  }> {
    const response = await this.s3Client.send(
      new HeadObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      })
    );

    return {
      sizeBytes:
        typeof response.ContentLength === 'number'
          ? response.ContentLength
          : null,
      contentType: response.ContentType ?? null,
      eTag: response.ETag ? response.ETag.replace(/"/g, '') : null,
    };
  }

  async generatePresignedUploadUrl(
    key: string,
    contentType: string,
    expiresIn: number = 900
  ): Promise<string> {
    const normalizedContentType = this.validateContentType(contentType);

    return await getSignedUrl(
      this.s3Client,
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        ContentType: normalizedContentType,
      }),
      { expiresIn }
    );
  }

  async generatePresignedPostUpload(
    key: string,
    contentType: string,
    maxUploadBytes: number,
    expiresIn: number = 900
  ): Promise<{ url: string; fields: Record<string, string> }> {
    const normalizedContentType = this.validateContentType(contentType);

    return await createPresignedPost(this.s3Client, {
      Bucket: this.bucketName,
      Key: key,
      Conditions: [
        ['content-length-range', 1, maxUploadBytes],
        ['eq', '$Content-Type', normalizedContentType],
        ['eq', '$key', key],
      ],
      Fields: {
        'Content-Type': normalizedContentType,
      },
      Expires: expiresIn,
    });
  }

  async getFile(key: string): Promise<Buffer> {
    const response = await this.s3Client.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      })
    );

    if (!response.Body) {
      throw new Error(`S3 object body is empty for key: ${key}`);
    }

    const bytes = await response.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  async deleteFile(key: string): Promise<void> {
    await this.s3Client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      })
    );
  }

  private parseBoolean(
    value: string | undefined,
    defaultValue: boolean
  ): boolean {
    if (!value) {
      return defaultValue;
    }

    return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
  }

  private validateContentType(contentType: string): string {
    if (typeof contentType !== 'string' || !contentType.trim()) {
      throw new Error(
        'Content-Type is required and must be a non-empty string'
      );
    }

    const normalizedType = contentType.split(';')[0]?.trim().toLowerCase();
    if (!normalizedType) {
      throw new Error('Invalid Content-Type format');
    }

    if (!this.allowedContentTypes.has(normalizedType)) {
      this.logger.warn(`Content-Type validation failed: ${contentType}`);
      throw new Error(
        `Content-Type "${contentType}" is not allowed. ` +
          `Allowed types: ${Array.from(this.allowedContentTypes).join(', ')}`
      );
    }

    return normalizedType;
  }
}
