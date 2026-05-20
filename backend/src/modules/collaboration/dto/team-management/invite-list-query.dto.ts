import { IsEnum, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../pagination-query.dto';

export enum InviteStatusFilter {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  REVOKED = 'revoked',
  EXPIRED = 'expired',
}

export class InviteListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: InviteStatusFilter,
    description: 'Filter invites by status',
    example: InviteStatusFilter.PENDING,
  })
  @IsOptional()
  @IsEnum(InviteStatusFilter)
  status?: InviteStatusFilter;
}
