import { ApiProperty } from '@nestjs/swagger';

export class PresignUploadResponseDto {
  @ApiProperty({
    description: 'Attachment ID for tracking the upload',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  attachment_id!: string;

  @ApiProperty({
    description: 'Presigned URL for uploading the file to S3',
    example: 'https://s3.amazonaws.com/bucket/key?X-Amz-Signature=...',
  })
  upload_url!: string;

  @ApiProperty({
    description: 'HTTP headers to include when uploading',
    example: { 'Content-Type': 'application/pdf' },
  })
  upload_headers!: {
    'Content-Type': string;
  };

  @ApiProperty({
    description: 'URL expiration time in seconds',
    example: 900,
  })
  expires_in!: number;
}
