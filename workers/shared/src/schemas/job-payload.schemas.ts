import { z } from 'zod';

// Step 15 — W3C traceparent field shared across all job payload schemas.
// Optional for backward compatibility with pre-v1 jobs that carry no tracing header.
const traceparentField = z
  .string()
  .regex(/^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/)
  .optional();

export const SubmissionJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  recovery_reason: z
    .enum(['orphaned_submitted_project', 'processing_zero_tasks'])
    .optional(),
  traceparent: traceparentField,
});

export const TaskJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  task_row_id: z.string().uuid(),
  task_id: z.string(),
  task_name: z.string().optional(),
  assigned_agent: z.string().min(1),
  tenant_id: z.string().uuid().optional(),
  tenant_tier: z.enum(['free', 'basic', 'premium', 'enterprise']).optional(),
  queue_priority: z.number().int().positive().optional(),
  refinement_version_id: z.string().uuid().optional(),
  traceparent: traceparentField,
});

export const SynthesisJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  report_version_number: z.number().int().positive().optional(),
  report_version_id: z.string().uuid().optional(),
  is_refinement: z.boolean().optional(),
  is_degraded: z.boolean().optional(),
  failed_task_count: z.number().int().nonnegative().optional(),
  traceparent: traceparentField,
});

export const RefinementJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  report_version_id: z.string().uuid(),
  base_report_version_id: z.string().uuid(),
  sections: z.array(z.unknown()),
  instructions: z.string().optional(),
  affected_tasks: z.array(
    z.object({
      task_id: z.string(),
      task_name: z.string(),
      assigned_agent: z.string(),
      original_task_id: z.string().optional(),
    })
  ),
  traceparent: traceparentField,
});

export const PdfJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  report_version_id: z.string().uuid(),
  traceparent: traceparentField,
});

export const EmbeddingsJobPayloadSchema = z.object({
  correlationId: z.string().uuid().optional(),
  researchProjectId: z.string().uuid(),
  reportVersionId: z.string().uuid(),
});

export const MonitoringFrequencySchema = z.enum(['daily', 'weekly', 'monthly']);
export const MonitoringSeveritySchema = z.enum([
  'low',
  'medium',
  'high',
  'critical',
]);

export const MonitoringScrapeJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  researchProjectId: z.string().uuid(),
  monitoringConfigId: z.string().uuid(),
  traceparent: traceparentField,
});

export const ExportFormatSchema = z.enum(['docx', 'md', 'html']);

export const ExportJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  research_project_id: z.string().uuid(),
  report_version_id: z.string().uuid(),
  format: ExportFormatSchema,
  requested_by: z.string().uuid(),
  export_id: z.string().uuid(),
  traceparent: traceparentField,
});

export const WeeklyDigestJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  userId: z.string().uuid().nullable().optional(),
  traceparent: traceparentField,
});

export const EmailJobPayloadSchema = z.object({
  job_id: z.string().optional(),
  correlation_id: z.string().uuid().optional(),
  type: z.enum([
    'email_verification',
    'password_reset',
    'invite',
    'payment_failed',
    'monitoring_alert',
    'weekly_digest',
  ]),
  userId: z.string().uuid().optional(),
  email: z.string().email(),
  token: z.string().optional(),
  idempotencyKey: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional().default({}),
  traceparent: traceparentField,
});

export type SubmissionJobPayload = z.infer<typeof SubmissionJobPayloadSchema>;
export type TaskJobPayload = z.infer<typeof TaskJobPayloadSchema>;
export type SynthesisJobPayload = z.infer<typeof SynthesisJobPayloadSchema>;
export type RefinementJobPayload = z.infer<typeof RefinementJobPayloadSchema>;
export type PdfJobPayload = z.infer<typeof PdfJobPayloadSchema>;
export type EmbeddingsJobPayload = z.infer<typeof EmbeddingsJobPayloadSchema>;
export type MonitoringScrapeJobPayload = z.infer<
  typeof MonitoringScrapeJobPayloadSchema
>;
export type ExportFormat = z.infer<typeof ExportFormatSchema>;
export type ExportJobPayload = z.infer<typeof ExportJobPayloadSchema>;
export type WeeklyDigestJobPayload = z.infer<
  typeof WeeklyDigestJobPayloadSchema
>;
export type EmailJobPayload = z.infer<typeof EmailJobPayloadSchema>;
