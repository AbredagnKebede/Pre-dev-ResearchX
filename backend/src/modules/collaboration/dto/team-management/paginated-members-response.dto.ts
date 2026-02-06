import { ApiProperty } from '@nestjs/swagger';
import { MemberResponseDto } from './member-response.dto';

export class PaginatedMembersResponseDto {
  @ApiProperty({ type: [MemberResponseDto] })
  data!: MemberResponseDto[];

  @ApiProperty({
    type: 'object',
    properties: {
      page: { type: 'number', example: 1 },
      limit: { type: 'number', example: 20 },
      total: { type: 'number', example: 5 },
    },
  })
  pagination!: {
    page: number;
    limit: number;
    total: number;
  };
}
