import { ApiProperty } from '@nestjs/swagger';

export class CompleteUploadResponseDto {
  @ApiProperty({
    description: 'Attachment ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  attachment_id!: string;

  @ApiProperty({
    description: 'Upload status',
    example: 'completed',
    enum: ['completed'],
  })
  status!: 'completed';
}
