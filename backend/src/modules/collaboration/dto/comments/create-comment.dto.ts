import { IsString, IsNotEmpty, IsOptional, IsUUID } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateCommentDto {
  @ApiProperty({
    description: 'Comment content',
    example: 'This section needs more detail on market size.',
  })
  @IsString()
  @IsNotEmpty()
  content!: string;

  @ApiProperty({
    description: 'Section name (optional)',
    example: 'Market Analysis',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  section_name?: string | null;

  @ApiProperty({
    description: 'Parent comment ID for threading (optional)',
    example: 'uuid',
    required: false,
    nullable: true,
  })
  @IsUUID()
  @IsOptional()
  parent_comment_id?: string | null;
}
