import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InviteResponseDto } from './invite-response.dto';

export class InvitedByUserDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'owner@example.com' })
  email!: string;

  @ApiPropertyOptional({ example: 'Ada' })
  first_name?: string;

  @ApiPropertyOptional({ example: 'Lovelace' })
  last_name?: string;
}

export class InviteListItemDto extends InviteResponseDto {
  @ApiProperty({
    enum: ['pending', 'accepted', 'revoked', 'expired'],
    example: 'pending',
  })
  status!: string;

  @ApiProperty({ example: '2024-01-08T10:30:00Z' })
  created_at!: string;

  @ApiPropertyOptional({ type: InvitedByUserDto })
  invited_by?: InvitedByUserDto;
}

export class PaginatedInvitesResponseDto {
  @ApiProperty({ type: [InviteListItemDto] })
  data!: InviteListItemDto[];

  @ApiProperty({
    type: 'object',
    properties: {
      page: { type: 'number', example: 1 },
      limit: { type: 'number', example: 20 },
      total: { type: 'number', example: 3 },
      total_pages: { type: 'number', example: 1 },
    },
  })
  pagination!: {
    page: number;
    limit: number;
    total: number;
    total_pages: number;
  };
}
