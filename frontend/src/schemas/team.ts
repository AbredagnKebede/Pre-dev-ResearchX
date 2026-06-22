import { z } from 'zod';

export const createInviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(['editor', 'viewer', 'commenter']),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(['editor', 'viewer', 'commenter']),
});

export type CreateInviteDto = z.infer<typeof createInviteSchema>;
export type UpdateMemberRoleDto = z.infer<typeof updateMemberRoleSchema>;
