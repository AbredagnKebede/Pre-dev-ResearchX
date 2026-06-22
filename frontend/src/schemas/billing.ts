import { z } from 'zod';

export const subscribeSchema = z.object({
  tier: z.enum(['basic', 'premium', 'enterprise']),
});

export const updateSubscriptionSchema = z.object({
  tier: z.enum(['basic', 'premium', 'enterprise']),
});

export type SubscribeDto = z.infer<typeof subscribeSchema>;
export type UpdateSubscriptionDto = z.infer<typeof updateSubscriptionSchema>;
