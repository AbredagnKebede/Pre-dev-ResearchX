import { ApiProperty } from '@nestjs/swagger';
import { ActivityResponseDto } from './activity-response.dto';

export class PaginatedActivityResponseDto {
  @ApiProperty({ type: [ActivityResponseDto] })
  data!: ActivityResponseDto[];

  @ApiProperty({
    type: 'object',
    properties: {
      page: { type: 'number', example: 1 },
      limit: { type: 'number', example: 50 },
      total: { type: 'number', example: 100 },
    },
  })
  pagination!: {
    page: number;
    limit: number;
    total: number;
  };
}
