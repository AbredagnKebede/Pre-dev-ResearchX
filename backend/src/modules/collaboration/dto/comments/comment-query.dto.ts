import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../pagination-query.dto';

export class CommentQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'Market Analysis' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  @IsOptional()
  section_name?: string;
}
