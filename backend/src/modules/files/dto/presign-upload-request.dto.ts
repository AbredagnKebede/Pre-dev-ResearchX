import { IsString, IsNotEmpty, IsInt, Min, Max, IsUUID, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

export class PresignUploadRequestDto {
  @ApiProperty({
    description: 'Research project ID to attach the file to',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsUUID()
  @IsNotEmpty()
  research_project_id!: string;

  @ApiProperty({
    description: 'Original file name',
    example: 'document.pdf',
    maxLength: 500,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  file_name!: string;

  @ApiProperty({
    description: 'MIME content type of the file',
    example: 'application/pdf',
  })
  @IsString()
  @IsNotEmpty()
  content_type!: string;

  @ApiProperty({
    description: 'File size in bytes',
    example: 1048576,
    minimum: 1,
    maximum: MAX_UPLOAD_BYTES,
  })
  @IsInt()
  @Min(1)
  @Max(MAX_UPLOAD_BYTES)
  size_bytes!: number;
}
