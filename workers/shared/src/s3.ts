import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const DEFAULT_REGION = 'us-east-1';
const DEFAULT_BUCKET = 'researchx-dev-documents';

function parseBoolean(value: string | undefined, defaultValue: boolean): boolean {
  if (!value) {
    return defaultValue;
  }

  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

export function resolveS3BucketName(): string | null {
  return (
    process.env.S3_BUCKET_NAME ||
    process.env.AWS_S3_BUCKET ||
    process.env.S3_BUCKET ||
    process.env.BUCKET_NAME ||
    null
  );
}

export function createS3Client(): S3Client {
  const endpoint = process.env.AWS_ENDPOINT_URL?.trim();
  const region = process.env.AWS_REGION || DEFAULT_REGION;
  const forcePathStyle = parseBoolean(process.env.S3_FORCE_PATH_STYLE, Boolean(endpoint));
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();
  const shouldInjectCredentials = Boolean(endpoint) || (Boolean(accessKeyId) && Boolean(secretAccessKey));

  return new S3Client({
    region,
    endpoint: endpoint || undefined,
    forcePathStyle,
    credentials: shouldInjectCredentials
      ? {
          accessKeyId: accessKeyId || 'test',
          secretAccessKey: secretAccessKey || 'test',
        }
      : undefined,
  });
}

export async function uploadBufferToS3(
  key: string,
  body: Buffer,
  contentType?: string,
): Promise<string> {
  const bucketName = resolveS3BucketName() || DEFAULT_BUCKET;
  const s3Client = createS3Client();

  await s3Client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );

  return key;
}
