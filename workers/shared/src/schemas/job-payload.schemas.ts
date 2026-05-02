import { z } from 'zod';

export const SubmissionJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
});

export const TaskJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  task_row_id: z.string().uuid(),
  task_id: z.string(),
  task_name: z.string().optional(),
  assigned_agent: z.string().min(1),
  refinement_version_id: z.string().uuid().optional(),
});

export const SynthesisJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  report_version_number: z.number().int().positive().optional(),
  report_version_id: z.string().uuid().optional(),
  is_refinement: z.boolean().optional(),
});

export const RefinementJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  report_version_id: z.string().uuid(),
  base_report_version_id: z.string().uuid(),
  sections: z.array(z.unknown()),
  instructions: z.string().optional(),
  affected_tasks: z.array(z.object({
    task_id: z.string(),
    task_name: z.string(),
    assigned_agent: z.string(),
    original_task_id: z.string().optional(),
  })),
});

export const PdfJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  report_version_id: z.string().uuid(),
});

export const EmbeddingsJobPayloadSchema = z.object({
  correlationId: z.string().uuid().optional(),
  researchProjectId: z.string().uuid(),
  reportVersionId: z.string().uuid(),
});

export type SubmissionJobPayload = z.infer<typeof SubmissionJobPayloadSchema>;
export type TaskJobPayload = z.infer<typeof TaskJobPayloadSchema>;
export type SynthesisJobPayload = z.infer<typeof SynthesisJobPayloadSchema>;
export type RefinementJobPayload = z.infer<typeof RefinementJobPayloadSchema>;
export type PdfJobPayload = z.infer<typeof PdfJobPayloadSchema>;
export type EmbeddingsJobPayload = z.infer<typeof EmbeddingsJobPayloadSchema>;
