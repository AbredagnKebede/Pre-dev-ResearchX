import { IsString, IsOptional, IsUUID, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

export class CompleteUploadRequestDto {
  @ApiProperty({
    description: 'Attachment ID from presign-upload response',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsUUID()
  @IsString()
  attachment_id!: string;

  @ApiPropertyOptional({
    description: 'SHA-256 checksum of the uploaded file (optional)',
    example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    maxLength: 64,
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value
  )
  @IsString()
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/, {
    message: 'checksum must be a valid SHA-256 hex string',
  })
  checksum?: string;
}
