import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as teamApi from '../api/team';
import {
  createInviteSchema,
  updateMemberRoleSchema,
  type CreateInviteDto,
  type UpdateMemberRoleDto,
} from '../schemas/team';
import type { InviteDto } from '../types';

const teamKeys = {
  members: (researchId: string) => ['team', researchId, 'members'] as const,
  invites: (researchId: string) => ['team', researchId, 'invites'] as const,
};

export const useInviteForm = () =>
  useForm<CreateInviteDto>({
    resolver: zodResolver(createInviteSchema),
    defaultValues: { email: '', role: 'viewer' },
  });

export const useMemberRoleForm = () =>
  useForm<UpdateMemberRoleDto>({
    resolver: zodResolver(updateMemberRoleSchema),
    defaultValues: { role: 'viewer' },
  });

export const useMembers = (researchId: string | undefined) =>
  useQuery({
    queryKey: teamKeys.members(researchId ?? ''),
    queryFn: () => teamApi.listMembers(researchId ?? ''),
    enabled: Boolean(researchId),
  });

export const useInvites = (researchId: string | undefined) =>
  useQuery({
    queryKey: teamKeys.invites(researchId ?? ''),
    queryFn: () => teamApi.listInvites(researchId ?? ''),
    enabled: Boolean(researchId),
  });

export const useInviteMember = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateInviteDto) => teamApi.inviteMember(researchId, payload),
    onSuccess: (invite) =>
      queryClient.setQueryData<InviteDto[]>(teamKeys.invites(researchId), (current = []) => [invite, ...current.filter((item) => item.id !== invite.id)]),
  });
};

export const useRevokeInvite = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (inviteId: string) => teamApi.revokeInvite(researchId, inviteId),
    onSuccess: (_response, inviteId) =>
      queryClient.setQueryData<InviteDto[]>(teamKeys.invites(researchId), (current = []) => current.filter((invite) => invite.id !== inviteId)),
  });
};

export const useResendInvite = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (inviteId: string) => teamApi.resendInvite(researchId, inviteId),
    onSuccess: (invite) =>
      queryClient.setQueryData<InviteDto[]>(teamKeys.invites(researchId), (current = []) => [invite, ...current.filter((item) => item.id !== invite.id)]),
  });
};

export const useUpdateMemberRole = (researchId: string, memberId?: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ memberId: targetMemberId, payload }: { memberId?: string; payload: UpdateMemberRoleDto }) => {
      const resolvedMemberId = targetMemberId ?? memberId;

      if (!resolvedMemberId) {
        throw new Error('Missing member id.');
      }

      return teamApi.updateMemberRole(researchId, resolvedMemberId, payload);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: teamKeys.members(researchId) }),
  });
};

export const useRemoveMember = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (memberId: string) => teamApi.removeMember(researchId, memberId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: teamKeys.members(researchId) }),
  });
};

export const useAcceptInvite = () =>
  useMutation({
    mutationFn: teamApi.acceptInvite,
  });
