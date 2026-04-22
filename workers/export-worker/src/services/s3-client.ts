import { uploadBufferToS3 } from '@workers/shared/s3';

export async function uploadToS3(key: string, buffer: Buffer, contentType?: string): Promise<string> {
  return uploadBufferToS3(key, buffer, contentType);
}
