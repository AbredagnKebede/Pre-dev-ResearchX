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

export class AvailableSectionDto {
  @ApiProperty({ description: 'Section name (task name)' })
  section_name!: string;

  @ApiProperty({ description: 'Task ID (e.g., ST-001)' })
  task_id!: string;

  @ApiProperty({ description: 'Assigned agent for this section' })
  assigned_agent!: string;

  @ApiProperty({ description: 'Completion timestamp', required: false })
  completed_at!: Date | null;
}

export class AvailableSectionsResponseDto {
  @ApiProperty({ description: 'Research project ID' })
  research_project_id!: string;

  @ApiProperty({ type: [AvailableSectionDto], description: 'List of available sections for refinement' })
  available_sections!: AvailableSectionDto[];

  @ApiProperty({ description: 'Total number of available sections' })
  total_available!: number;
}

