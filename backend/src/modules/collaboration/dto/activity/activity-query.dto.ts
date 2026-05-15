import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../pagination-query.dto';

export class ActivityQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'commented' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(80)
  @IsOptional()
  action?: string;
}
