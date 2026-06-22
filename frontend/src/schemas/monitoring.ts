import { z } from 'zod';

export const monitoringAlertThresholdsSchema = z.object({
  low: z.boolean().optional(),
  medium: z.boolean().optional(),
  high: z.boolean().optional(),
  critical: z.boolean().optional(),
});

export const monitoringConfigPayloadSchema = z.object({
  competitors: z.array(z.string()),
  keywords: z.array(z.string()),
  regulatoryJurisdictions: z.array(z.string()),
  alertThresholds: monitoringAlertThresholdsSchema,
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  lastScrapeAt: z.string().nullable().optional(),
});

export const monitoringConfigSchema = z.object({
  id: z.string().optional(),
  researchProjectId: z.string().optional(),
  enabled: z.boolean(),
  config: monitoringConfigPayloadSchema,
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type MonitoringAlertThresholdsDto = z.infer<typeof monitoringAlertThresholdsSchema>;
export type MonitoringConfigPayloadDto = z.infer<typeof monitoringConfigPayloadSchema>;
export type MonitoringConfigDto = z.infer<typeof monitoringConfigSchema>;
