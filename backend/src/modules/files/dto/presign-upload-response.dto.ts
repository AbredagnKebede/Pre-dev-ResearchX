/* istanbul ignore file -- Swagger response DTO declarations have no executable branches. */
import { ApiProperty } from '@nestjs/swagger';

export class PresignUploadResponseDto {
  @ApiProperty({
    description: 'Attachment ID for tracking the upload',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  attachment_id!: string;

  @ApiProperty({
    description: 'HTTP method the client must use for the direct S3 upload',
    example: 'POST',
    enum: ['POST'],
  })
  upload_method!: 'POST';

  @ApiProperty({
    description: 'Presigned S3 POST URL for uploading the file',
    example: 'https://s3.amazonaws.com/bucket/key?X-Amz-Signature=...',
  })
  upload_url!: string;

  @ApiProperty({
    description: 'Multipart form fields to include when uploading to S3',
    example: {
      key: 'attachments/123e4567-e89b-12d3-a456-426614174000/file.pdf',
      'Content-Type': 'application/pdf',
      policy: '...',
      'x-amz-signature': '...',
    },
  })
  upload_fields!: Record<string, string>;

  @ApiProperty({
    description: 'URL expiration time in seconds',
    example: 900,
  })
  expires_in!: number;
}
