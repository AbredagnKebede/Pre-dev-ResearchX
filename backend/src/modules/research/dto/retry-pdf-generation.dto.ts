import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Min } from 'class-validator';

export class RetryPdfGenerationDto {
  @ApiPropertyOptional({
    description:
      'Specific report version number to retry (defaults to latest failed version)',
    example: 1,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  version_number?: number;
}
