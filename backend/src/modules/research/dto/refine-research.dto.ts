import {
  IsString,
  IsNotEmpty,
  IsArray,
  IsOptional,
  IsNumber,
  Min,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RefineResearchDto {
  @ApiProperty({
    description: 'Section names to refine',
    example: ['Market Analysis', 'Financial Projections'],
    type: [String],
  })
  @IsArray()
  @IsNotEmpty()
  @IsString({ each: true })
  sections!: string[];

  @ApiProperty({
    description: 'User instructions for refinement',
    example:
      'Add more detail on competitor pricing and include Series A funding benchmarks',
    maxLength: 2000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  instructions!: string;

  @ApiPropertyOptional({
    description: 'Base version number to refine from (defaults to latest)',
    example: 1,
    minimum: 1,
  })
  @IsNumber()
  @IsOptional()
  @Min(1)
  base_version_number?: number;
}
