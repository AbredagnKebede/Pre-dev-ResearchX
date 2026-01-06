import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RefineResearchResponseDto {
  @ApiProperty({
    description: 'Refinement job ID',
    example: 'uuid',
  })
  refinement_id!: string;

  @ApiProperty({
    description: 'Research project ID',
    example: 'uuid',
  })
  research_project_id!: string;

  @ApiProperty({
    description: 'Refinement status',
    enum: ['queued', 'processing', 'completed', 'failed'],
    example: 'queued',
  })
  status!: 'queued' | 'processing' | 'completed' | 'failed';

  @ApiProperty({
    description: 'New version number that will be created',
    example: 2,
  })
  new_version_number!: number;

  @ApiProperty({
    description: 'Sections that will be refined',
    example: ['Market Analysis', 'Financial Projections'],
    type: [String],
  })
  affected_sections!: string[];

  @ApiPropertyOptional({
    description: 'Estimated completion time in seconds',
    example: 180,
  })
  estimated_completion_seconds?: number;
}

