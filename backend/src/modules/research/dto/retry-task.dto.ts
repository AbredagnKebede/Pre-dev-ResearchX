import { ApiProperty } from '@nestjs/swagger';

/**
 * Step 12 — Per-Section Retry response.
 * Returned with HTTP 202 on success; the worker picks up the job and the
 * client polls `/research/:id/status` for completion.
 */
export class RetryTaskResponseDto {
  @ApiProperty({ description: 'Research project the task belongs to' })
  research_project_id!: string;

  @ApiProperty({ description: 'Internal task row ID (research_tasks.id)' })
  task_row_id!: string;

  @ApiProperty({
    description: 'Task name forwarded to the agent (research_tasks.task_name)',
  })
  task_name!: string;

  @ApiProperty({ description: 'Agent that will execute the retry' })
  assigned_agent!: string;

  @ApiProperty({
    description: 'BullMQ job ID — globally unique, includes attempt number',
    example: 'task-uuid-retry-3-1715000000000',
  })
  job_id!: string;

  @ApiProperty({ description: "'queued' once the job is enqueued" })
  status!: 'queued';

  @ApiProperty({
    description: 'Attempt number this retry will execute (1-indexed)',
  })
  attempt_number!: number;
}
