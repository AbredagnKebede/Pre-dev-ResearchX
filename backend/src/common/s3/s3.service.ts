import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * Mock S3 Service for Development
 * Stores files locally in ./storage/s3-mock/ instead of actual S3
 */
@Injectable()
export class S3Service {
  private readonly bucketName: string;
  private readonly storagePath!: string;
  private readonly isMock: boolean;

  constructor(private configService: ConfigService) {
    this.bucketName = this.configService.get<string>('S3_BUCKET_NAME') || 'researchx-dev-documents';
    this.isMock = !this.configService.get<string>('AWS_ACCESS_KEY_ID') || 
                  this.configService.get<string>('NODE_ENV') === 'development';
    
    // For mock, use shared storage at monorepo root
    if (this.isMock) {
      // Backend is in backend/, so go up one level to monorepo root
      const monorepoRoot = path.resolve(process.cwd(), '..');
      this.storagePath = path.join(monorepoRoot, 'storage', 's3-mock', this.bucketName);
      this.ensureStorageDirectory();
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
    _contentType?: string,
  ): Promise<string> {
    if (this.isMock) {
      // Mock: Save to local filesystem
      const filePath = path.join(this.storagePath, key);
      const dir = path.dirname(filePath);
      
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(filePath, body);
      
      console.log(`[MOCK S3] Uploaded file to: ${filePath}`);
      return key;
    } else {
      // Real S3 upload (for production)
      // TODO: Implement actual S3 upload when needed
      throw new Error('Real S3 upload not implemented yet. Use mock mode for development.');
    }
  }

  /**
   * Generate a presigned URL for file download
   * @param key S3 key
   * @param expiresIn Expiration time in seconds (default: 24 hours)
   * @returns Presigned URL
   */
  async getPresignedUrl(key: string, _expiresIn: number = 86400): Promise<string> {
    if (this.isMock) {
      // Mock: Return local file URL or a mock URL
      // In development, we can return a direct file path or a local server URL
      const filePath = path.join(this.storagePath, key);
      
      // Check if file exists
      try {
        await fs.access(filePath);
        // Return a mock URL that the backend can serve
        return `/api/v1/files/download?key=${encodeURIComponent(key)}`;
      } catch {
        throw new Error(`File not found: ${key}`);
      }
    } else {
      // Real S3 presigned URL
      // TODO: Implement actual presigned URL generation when needed
      throw new Error('Real S3 presigned URL not implemented yet. Use mock mode for development.');
    }
  }

  /**
   * Get file buffer from S3 (or mock storage)
   * @param key S3 key
   * @returns File buffer
   */
  async getFile(key: string): Promise<Buffer> {
    if (this.isMock) {
      const filePath = path.join(this.storagePath, key);
      return await fs.readFile(filePath);
    } else {
      // Real S3 download
      // TODO: Implement actual S3 download when needed
      throw new Error('Real S3 download not implemented yet. Use mock mode for development.');
    }
  }

  /**
   * Delete a file from S3 (or mock storage)
   * @param key S3 key
   */
  async deleteFile(key: string): Promise<void> {
    if (this.isMock) {
      const filePath = path.join(this.storagePath, key);
      try {
        await fs.unlink(filePath);
        console.log(`[MOCK S3] Deleted file: ${filePath}`);
      } catch (error) {
        // File might not exist, ignore
        console.warn(`[MOCK S3] File not found for deletion: ${filePath}`);
      }
    } else {
      // Real S3 delete
      // TODO: Implement actual S3 delete when needed
      throw new Error('Real S3 delete not implemented yet. Use mock mode for development.');
    }
  }
}

