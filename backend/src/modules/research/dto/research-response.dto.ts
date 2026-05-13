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
  @ApiProperty({
    type: [ResearchProjectResponseDto],
    description: 'List of research projects',
  })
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

  @ApiProperty({
    type: [AvailableSectionDto],
    description: 'List of available sections for refinement',
  })
  available_sections!: AvailableSectionDto[];

  @ApiProperty({ description: 'Total number of available sections' })
  total_available!: number;
}

export class VersionHistoryItemDto {
  @ApiProperty({ description: 'Version ID (UUID)' })
  version_id!: string;

  @ApiProperty({ description: 'Version number' })
  version_number!: number;

  @ApiProperty({
    description: 'Version status',
    enum: ['generating', 'ready', 'failed'],
  })
  status!: string;

  @ApiProperty({ description: 'Creation timestamp' })
  created_at!: Date;

  @ApiProperty({
    description: 'User ID who created this version',
    required: false,
    nullable: true,
  })
  created_by!: string | null;

  @ApiProperty({
    description: 'Parent version ID (null for root version)',
    required: false,
    nullable: true,
  })
  parent_report_version_id!: string | null;

  @ApiProperty({
    description: 'Version notes/description',
    required: false,
    nullable: true,
  })
  notes!: string | null;

  @ApiProperty({
    description: 'Number of pages in the report',
    required: false,
    nullable: true,
  })
  page_count!: number | null;

  @ApiProperty({
    description: 'File size in bytes',
    required: false,
    nullable: true,
  })
  file_size_bytes!: bigint | number | null;
}

export class PaginationMetaDto {
  @ApiProperty({ description: 'Current page number' })
  page!: number;

  @ApiProperty({ description: 'Number of items per page' })
  limit!: number;

  @ApiProperty({ description: 'Total number of items' })
  total_count!: number;

  @ApiProperty({ description: 'Total number of pages' })
  total_pages!: number;
}

export class VersionHistoryResponseDto {
  @ApiProperty({
    type: [VersionHistoryItemDto],
    description: 'List of report versions',
  })
  data!: VersionHistoryItemDto[];

  @ApiProperty({ type: PaginationMetaDto, description: 'Pagination metadata' })
  pagination!: PaginationMetaDto;
}

export class RollbackResponseDto {
  @ApiProperty({ description: 'New version ID created from rollback' })
  version_id!: string;

  @ApiProperty({ description: 'New version number' })
  version_number!: number;

  @ApiProperty({
    description: 'Version status',
    enum: ['generating', 'ready', 'failed'],
  })
  status!: string;

  @ApiProperty({ description: 'Creation timestamp' })
  created_at!: Date;

  @ApiProperty({
    description: 'Parent version ID (the version rolled back to)',
  })
  parent_report_version_id!: string;

  @ApiProperty({ description: 'Research project ID' })
  research_project_id!: string;
}

export class DeleteResearchResponseDto {
  @ApiProperty({ description: 'Deletion request ID' })
  deletion_id!: string;

  @ApiProperty({ description: 'Deletion job status', enum: ['queued'] })
  status!: 'queued';

  @ApiProperty({ description: 'Deletion queue acknowledgement message' })
  message!: string;
}

export class ExportResponseDto {
  @ApiProperty({
    description: 'Export job ID (attachment ID after completion)',
  })
  export_id!: string;

  @ApiProperty({ description: 'Export status', enum: ['queued'] })
  status!: 'queued';

  @ApiProperty({ description: 'Estimated completion time in seconds' })
  estimated_completion_seconds!: number;
}

export class RetryPdfGenerationResponseDto {
  @ApiProperty({ description: 'Research project ID' })
  research_project_id!: string;

  @ApiProperty({ description: 'Report version ID being retried' })
  report_version_id!: string;

  @ApiProperty({ description: 'Report version number being retried' })
  version_number!: number;

  @ApiProperty({ description: 'Retry queue job ID' })
  job_id!: string;

  @ApiProperty({ description: 'Retry queue status', enum: ['queued'] })
  status!: 'queued';

  @ApiProperty({ description: 'Estimated completion time in seconds' })
  estimated_completion_seconds!: number;
}

export class ExportDownloadResponseDto {
  @ApiProperty({ description: 'Presigned download URL' })
  download_url!: string;

  @ApiProperty({ description: 'URL expiration time in seconds' })
  expires_in!: number;
}

export class ResearchDownloadResponseDto extends ExportDownloadResponseDto {
  @ApiProperty({ description: 'Downloaded report file name' })
  file_name!: string;

  @ApiProperty({ description: 'Report version ID used for the download' })
  report_version_id!: string;

  @ApiProperty({ description: 'Report version number used for the download' })
  version_number!: number;

  @ApiProperty({
    description: 'Report generation status for the downloaded PDF',
    enum: ['ready', 'degraded'],
  })
  report_status!: 'ready' | 'degraded';

  @ApiProperty({
    description:
      'Synthesis quality metadata, present when the report was degraded',
    required: false,
    nullable: true,
  })
  synthesis_quality!: unknown | null;
}
