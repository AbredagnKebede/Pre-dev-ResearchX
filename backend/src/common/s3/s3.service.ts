import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';

/**
 * S3 Service with mock and production support
 * Mock mode: Stores files locally in ./storage/s3-mock/ instead of actual S3
 * Production mode: Uses AWS S3 (when credentials are configured)
 */
@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private readonly bucketName: string;
  private readonly storagePath!: string;
  private readonly isMock: boolean;
  private readonly signatureSecret: string;
  private readonly allowedContentTypes: Set<string>;

  constructor(private configService: ConfigService) {
    this.bucketName = this.configService.get<string>('S3_BUCKET_NAME') || 'researchx-dev-documents';
    this.isMock = !this.configService.get<string>('AWS_ACCESS_KEY_ID') || 
                  this.configService.get<string>('NODE_ENV') === 'development';
    
    // Signature secret for mock presigned URLs (in production, AWS handles this)
    this.signatureSecret = this.configService.get<string>('S3_SIGNATURE_SECRET') || 
                          this.configService.get<string>('JWT_SECRET') || 
                          'dev-signature-secret-change-in-production';
    
    // Content-type allowlist for security
    this.allowedContentTypes = new Set([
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
    
    // For mock, use shared storage at monorepo root
    if (this.isMock) {
      // Backend is in backend/, so go up one level to monorepo root
      const monorepoRoot = path.resolve(process.cwd(), '..');
      this.storagePath = path.join(monorepoRoot, 'storage', 's3-mock', this.bucketName);
      this.ensureStorageDirectory();
      this.logger.log(`S3 Service initialized in MOCK mode. Storage: ${this.storagePath}`);
    } else {
      this.logger.log(`S3 Service initialized in PRODUCTION mode. Bucket: ${this.bucketName}`);
      // Production mode: AWS SDK will be initialized when credentials are available
      // For now, we'll throw errors if AWS operations are attempted without SDK
    }
  }

  private async ensureStorageDirectory() {
    try {
      await fs.mkdir(this.storagePath, { recursive: true });
    } catch (error) {
      console.error('Failed to create storage directory:', error);
    }
  }

  /**
   * Upload a file to S3 (or mock storage)
   * @param key S3 key (path)
   * @param body File buffer or string
   * @param contentType MIME type
   * @returns S3 key
   */
  async uploadFile(
    key: string,
    body: Buffer | string,
    contentType?: string,
  ): Promise<string> {
    this.logger.debug(`Uploading file: ${key}, contentType: ${contentType || 'unknown'}`);
    
    if (this.isMock) {
      // Mock: Save to local filesystem
      const filePath = path.join(this.storagePath, key);
      const dir = path.dirname(filePath);
      
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(filePath, body);
      
      this.logger.debug(`[MOCK S3] Uploaded file to: ${filePath}`);
      return key;
    } else {
      // Real S3 upload (for production)
      // This will be implemented when AWS credentials are configured
      throw new Error(
        'AWS S3 upload requires AWS SDK configuration. ' +
        'Set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_REGION environment variables. ' +
        'Or use mock mode by setting NODE_ENV=development.'
      );
    }
  }

  /**
   * Generate a presigned URL for file download (GET)
   * @param key S3 key
   * @param expiresIn Expiration time in seconds (default: 1 hour = 3600 seconds)
   * @returns Presigned URL
   */
  async getPresignedUrl(key: string, expiresIn: number = 3600): Promise<string> {
    this.logger.debug(`Generating presigned GET URL for key: ${key}, expires in: ${expiresIn}s`);
    
    if (this.isMock) {
      const filePath = path.join(this.storagePath, key);
      
      // Check if file exists
      try {
        await fs.access(filePath);
      } catch {
        throw new Error(`File not found: ${key}`);
      }
      
      // Generate mock presigned URL with signature and expiration
      const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
      const signature = this.generateSignature(key, 'GET', expiresAt);
      const baseUrl = this.configService.get<string>('API_BASE_URL') || 'http://localhost:3000';
      
      const url = `${baseUrl}/api/v1/files/download?key=${encodeURIComponent(key)}&expires=${expiresAt}&signature=${signature}`;
      this.logger.debug(`Generated mock presigned GET URL: ${url}`);
      return url;
    } else {
      // Production: Use AWS SDK S3Client.getSignedUrl() with GetObjectCommand
      // This will be implemented when AWS credentials are configured
      // For now, throw error to indicate AWS SDK needs to be set up
      throw new Error(
        'AWS S3 presigned URL generation requires AWS SDK configuration. ' +
        'Set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_REGION environment variables. ' +
        'Or use mock mode by setting NODE_ENV=development.'
      );
    }
  }

  /**
   * Generate a presigned URL for file upload (PUT)
   * @param key S3 key
   * @param contentType MIME type of the file
   * @param expiresIn Expiration time in seconds (default: 15 minutes = 900 seconds)
   * @returns Presigned URL
   */
  async generatePresignedUploadUrl(
    key: string,
    contentType: string,
    expiresIn: number = 900,
  ): Promise<string> {
    this.logger.debug(
      `Generating presigned PUT URL for key: ${key}, contentType: ${contentType}, expires in: ${expiresIn}s`
    );
    
    // Validate content-type for security
    this.validateContentType(contentType);
    
    if (this.isMock) {
      // Generate mock presigned URL with signature and expiration
      const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
      const signature = this.generateSignature(key, 'PUT', expiresAt, contentType);
      const baseUrl = this.configService.get<string>('API_BASE_URL') || 'http://localhost:3000';
      
      const url = `${baseUrl}/api/v1/files/upload?key=${encodeURIComponent(key)}&contentType=${encodeURIComponent(contentType)}&expires=${expiresAt}&signature=${signature}`;
      this.logger.debug(`Generated mock presigned PUT URL: ${url}`);
      return url;
    } else {
      // Production: Use AWS SDK S3Client.getSignedUrl() with PutObjectCommand
      // This will be implemented when AWS credentials are configured
      // For now, throw error to indicate AWS SDK needs to be set up
      throw new Error(
        'AWS S3 presigned upload URL generation requires AWS SDK configuration. ' +
        'Set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_REGION environment variables. ' +
        'Or use mock mode by setting NODE_ENV=development.'
      );
    }
  }

  /**
   * Get file buffer from S3 (or mock storage)
   * @param key S3 key
   * @returns File buffer
   */
  async getFile(key: string): Promise<Buffer> {
    this.logger.debug(`Getting file: ${key}`);
    
    if (this.isMock) {
      const filePath = path.join(this.storagePath, key);
      return await fs.readFile(filePath);
    } else {
      // Real S3 download
      // This will be implemented when AWS credentials are configured
      throw new Error(
        'AWS S3 download requires AWS SDK configuration. ' +
        'Set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_REGION environment variables. ' +
        'Or use mock mode by setting NODE_ENV=development.'
      );
    }
  }

  /**
   * Delete a file from S3 (or mock storage)
   * @param key S3 key
   */
  async deleteFile(key: string): Promise<void> {
    this.logger.debug(`Deleting file: ${key}`);
    
    if (this.isMock) {
      const filePath = path.join(this.storagePath, key);
      try {
        await fs.unlink(filePath);
        this.logger.debug(`[MOCK S3] Deleted file: ${filePath}`);
      } catch (error) {
        // File might not exist, ignore
        this.logger.warn(`[MOCK S3] File not found for deletion: ${filePath}`);
      }
    } else {
      // Real S3 delete
      // This will be implemented when AWS credentials are configured
      throw new Error(
        'AWS S3 delete requires AWS SDK configuration. ' +
        'Set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_REGION environment variables. ' +
        'Or use mock mode by setting NODE_ENV=development.'
      );
    }
  }

  /**
   * Validate content-type against allowlist
   * @param contentType MIME type to validate
   * @throws Error if content-type is not allowed
   */
  private validateContentType(contentType: string): void {
    if (typeof contentType !== 'string' || !contentType.trim()) {
      throw new Error('Content-Type is required and must be a non-empty string');
    }
    
    // Normalize content-type (remove parameters like charset)
    // After the check above, contentType is guaranteed to be a non-empty string
    const firstPart = contentType.split(';')[0];
    if (!firstPart) {
      throw new Error('Invalid Content-Type format');
    }
    const normalizedType = firstPart.trim().toLowerCase();
    
    if (!this.allowedContentTypes.has(normalizedType)) {
      this.logger.warn(`Content-Type validation failed: ${contentType} is not in allowlist`);
      throw new Error(
        `Content-Type "${contentType}" is not allowed. ` +
        `Allowed types: ${Array.from(this.allowedContentTypes).join(', ')}`
      );
    }
  }

  /**
   * Generate signature for mock presigned URLs
   * Mimics AWS S3 signature behavior for development
   * @param key S3 key
   * @param method HTTP method (GET or PUT)
   * @param expiresAt Unix timestamp when URL expires
   * @param contentType Optional content-type for PUT requests
   * @returns Signature string
   */
  private generateSignature(
    key: string,
    method: 'GET' | 'PUT',
    expiresAt: number,
    contentType?: string,
  ): string {
    const stringToSign = `${method}\n${key}\n${expiresAt}${contentType ? `\n${contentType}` : ''}`;
    const signature = crypto
      .createHmac('sha256', this.signatureSecret)
      .update(stringToSign)
      .digest('hex');
    return signature;
  }

  /**
   * Validate signature for mock presigned URLs
   * Used by controllers to verify presigned URL authenticity
   * @param key S3 key
   * @param method HTTP method (GET or PUT)
   * @param expiresAt Unix timestamp when URL expires
   * @param signature Signature to validate
   * @param contentType Optional content-type for PUT requests
   * @returns True if signature is valid
   */
  validatePresignedUrlSignature(
    key: string,
    method: 'GET' | 'PUT',
    expiresAt: number,
    signature: string,
    contentType?: string,
  ): boolean {
    // Check expiration
    const now = Math.floor(Date.now() / 1000);
    if (expiresAt < now) {
      this.logger.warn(`Presigned URL expired. Expires: ${expiresAt}, Now: ${now}`);
      return false;
    }
    
    // Validate signature
    const expectedSignature = this.generateSignature(key, method, expiresAt, contentType);
    const isValid = crypto.timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(expectedSignature, 'hex'),
    );
    
    if (!isValid) {
      this.logger.warn(`Invalid presigned URL signature for key: ${key}`);
    }
    
    return isValid;
  }
}

