import { ApiProperty } from '@nestjs/swagger';
import { CommentResponseDto } from './comment-response.dto';

export class PaginatedCommentsResponseDto {
  @ApiProperty({ type: [CommentResponseDto] })
  data!: CommentResponseDto[];

  @ApiProperty({
    type: 'object',
    properties: {
      page: { type: 'number', example: 1 },
      limit: { type: 'number', example: 50 },
      total: { type: 'number', example: 10 },
    },
  })
  pagination!: {
    page: number;
    limit: number;
    total: number;
  };
}
