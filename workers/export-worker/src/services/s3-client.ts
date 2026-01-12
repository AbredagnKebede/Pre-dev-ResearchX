import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * Mock S3 upload function for export worker
 * Stores files locally in ./storage/s3-mock/ instead of actual S3
 * Uses shared storage at monorepo root so backend can access files
 */
export async function uploadToS3(key: string, buffer: Buffer, contentType?: string): Promise<string> {
  // Export worker is in workers/export-worker/, so go up two levels to monorepo root
  const monorepoRoot = path.resolve(process.cwd(), '../..');
  const bucketName = process.env.S3_BUCKET_NAME || 'researchx-dev-documents';
  const storagePath = path.join(monorepoRoot, 'storage', 's3-mock', bucketName);
  const filePath = path.join(storagePath, key);
  const dir = path.dirname(filePath);

  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(filePath, buffer);

  console.log(`[MOCK S3] Uploaded export file to: ${filePath} (${contentType || 'unknown type'})`);
  return key;
}
