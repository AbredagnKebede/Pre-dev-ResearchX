import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

export class CreateCommentDto {
  @ApiProperty({
    description: 'Comment content',
    example: 'This section needs more detail on market size.',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  content!: string;

  @ApiProperty({
    description: 'Section name (optional)',
    example: 'Market Analysis',
    required: false,
    nullable: true,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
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
