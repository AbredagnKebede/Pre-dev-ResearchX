import { ApiProperty } from '@nestjs/swagger';

export class ResearchProjectResponseDto {
  @ApiProperty({ description: 'Research project ID' })
  id!: string;

  @ApiProperty({ description: 'Project title' })
  title!: string;

  @ApiProperty({ description: 'Project status' })
  status!: string;

  @ApiProperty({ description: 'Created timestamp' })
  created_at!: Date;
}

export class ResearchStatusResponseDto {
  @ApiProperty({ description: 'Research project ID' })
  research_id!: string;

  @ApiProperty({ description: 'Current status' })
  status!: string;

  @ApiProperty({ description: 'Progress percentage', required: false })
  progress?: number;

  @ApiProperty({ description: 'Current stage', required: false })
  current_stage?: string;
}

export class ResearchListResponseDto {
  @ApiProperty({ type: [ResearchProjectResponseDto], description: 'List of research projects' })
  projects!: ResearchProjectResponseDto[];
}

