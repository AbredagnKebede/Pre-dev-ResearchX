import { ApiProperty } from '@nestjs/swagger';

export class CommentUserDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'John Doe', nullable: true })
  name!: string | null;

  @ApiProperty({ example: 'user@example.com' })
  email!: string;
}

export class CommentResponseDto {
  @ApiProperty({ example: 'uuid' })
  comment_id!: string;

  @ApiProperty({ example: 'This section needs more detail.' })
  content!: string;

  @ApiProperty({ example: 'Market Analysis', nullable: true })
  section_name!: string | null;

  @ApiProperty({ example: false })
  is_resolved!: boolean;

  @ApiProperty({ example: '2024-01-15T10:30:00Z' })
  created_at!: string;

  @ApiProperty({ example: '2024-01-15T10:30:00Z' })
  updated_at!: string;

  @ApiProperty({ type: CommentUserDto })
  user!: CommentUserDto;

  @ApiProperty({
    type: [CommentResponseDto],
    description: 'Nested child comments',
  })
  childComments!: CommentResponseDto[];
}
