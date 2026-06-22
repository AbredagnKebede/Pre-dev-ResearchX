import { z } from 'zod';

export const createCommentSchema = z.object({
  content: z.string().min(1).max(3_000),
  sectionName: z.string().min(1).optional(),
  parentCommentId: z.string().min(1).optional(),
});

export const updateCommentSchema = z.object({
  content: z.string().min(1).max(3_000).optional(),
  isResolved: z.boolean().optional(),
});

export type CreateCommentDto = z.infer<typeof createCommentSchema>;
export type UpdateCommentDto = z.infer<typeof updateCommentSchema>;
