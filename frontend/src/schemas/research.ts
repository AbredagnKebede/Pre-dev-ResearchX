import { z } from 'zod';

export const submitResearchSchema = z.object({
  title: z.string().min(3).max(500),
  description: z.string().min(10).max(5_000),
  industry: z.string().max(100).optional(),
  targetLocations: z.array(z.string().min(1).max(80)),
  implementationIntent: z.string().max(120).optional(),
  budgetRange: z.string().max(120).optional(),
  timelineGoal: z.string().max(120).optional(),
  constraints: z.array(z.string().min(1).max(200)),
});

export const refineResearchSchema = z.object({
  sections: z.array(z.string().min(1)).min(1),
  instructions: z.string().min(5).max(2_000),
  baseVersionNumber: z.number().int().positive().optional(),
});

export const rollbackResearchSchema = z.object({
  targetVersionId: z.string().min(1).optional(),
  targetVersionNumber: z.number().int().positive().optional(),
}).refine((value) => value.targetVersionId || value.targetVersionNumber, {
  message: 'Choose a version to restore.',
});

export const exportResearchSchema = z.object({
  format: z.enum(['docx', 'md', 'html']),
  versionNumber: z.number().int().positive().optional(),
});

export type SubmitResearchDto = z.infer<typeof submitResearchSchema>;
export type RefineResearchDto = z.infer<typeof refineResearchSchema>;
export type RollbackResearchDto = z.infer<typeof rollbackResearchSchema>;
export type ExportResearchDto = z.infer<typeof exportResearchSchema>;
