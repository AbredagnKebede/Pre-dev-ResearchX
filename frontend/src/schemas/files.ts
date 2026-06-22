import { z } from 'zod';

export const presignUploadRequestSchema = z.object({
  researchProjectId: z.string().min(1),
  fileName: z.string().min(1).max(500),
  contentType: z.string().min(1),
  sizeBytes: z.number().int().positive().max(20 * 1024 * 1024),
});

export const completeUploadRequestSchema = z.object({
  attachmentId: z.string().min(1),
  checksum: z.string().min(1).optional(),
});

export type PresignUploadRequestDto = z.infer<typeof presignUploadRequestSchema>;
export type CompleteUploadRequestDto = z.infer<typeof completeUploadRequestSchema>;
