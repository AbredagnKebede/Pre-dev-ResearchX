import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AttachmentMetadataResponseDto {
  @ApiProperty({
    description: 'Attachment ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  attachment_id!: string;

  @ApiProperty({
    description: 'Research project ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  research_project_id!: string;

  @ApiProperty({
    description: 'Attachment kind',
    example: 'user_upload',
    enum: ['user_upload', 'export', 'generated_report'],
  })
  kind!: string;

  @ApiProperty({
    description: 'Attachment status',
    example: 'completed',
    enum: ['pending', 'completed', 'failed'],
  })
  status!: string;

  @ApiProperty({
    description: 'Original file name',
    example: 'document.pdf',
  })
  file_name!: string;

  @ApiProperty({
    description: 'MIME content type',
    example: 'application/pdf',
    nullable: true,
  })
  content_type!: string | null;

  @ApiProperty({
    description: 'File size in bytes',
    example: 1048576,
    nullable: true,
  })
  size_bytes!: number | null;

  @ApiProperty({
    description: 'SHA-256 checksum',
    example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    nullable: true,
  })
  checksum!: string | null;

  @ApiProperty({
    description: 'User ID who created the attachment',
    example: '123e4567-e89b-12d3-a456-426614174000',
    nullable: true,
  })
  created_by!: string | null;

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2024-01-15T10:30:00Z',
  })
  created_at!: string;

  @ApiPropertyOptional({
    description:
      'Presigned download URL (only if include_download_url=true and status=completed)',
    example: 'https://s3.amazonaws.com/bucket/key?X-Amz-Signature=...',
  })
  download_url?: string;

  @ApiPropertyOptional({
    description:
      'Download URL expiration time in seconds (only if download_url is present)',
    example: 3600,
  })
  download_expires_in?: number;
}
