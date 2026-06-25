import { apiClient, unwrap } from './client';
import { extractArray, isRecord, toMessageResponse, toStringValue } from './normalizers';
import type { CreateInviteDto, UpdateMemberRoleDto } from '../schemas/team';
import type { InviteDto, MessageResponseDto, TeamMemberDto, UserDto } from '../types';

export const listMembers = (researchId: string): Promise<TeamMemberDto[]> =>
  unwrap(apiClient.get<unknown>(`/research/${researchId}/members`, { params: { page: 1, limit: 50 } })).then((response) =>
    extractArray<unknown>(response, ['data', 'members']).map((member) => normalizeMember(researchId, member)),
  );

export const inviteMember = (researchId: string, payload: CreateInviteDto): Promise<InviteDto> =>
  unwrap(apiClient.post<unknown>(`/research/${researchId}/invite`, payload)).then((response) => normalizeInvite(researchId, response));

export const listInvites = (researchId: string): Promise<InviteDto[]> =>
  unwrap(apiClient.get<unknown>(`/research/${researchId}/invites`, { params: { page: 1, limit: 20, status: 'pending' } })).then((response) =>
    extractArray<unknown>(response, ['data', 'invites']).map((invite) => normalizeInvite(researchId, invite)),
  );

export const revokeInvite = (researchId: string, inviteId: string): Promise<MessageResponseDto> =>
  unwrap(apiClient.post<unknown>(`/research/${researchId}/invites/${inviteId}/revoke`)).then((response) => toMessageResponse(response, 'Invite revoked.'));

export const resendInvite = (researchId: string, inviteId: string): Promise<InviteDto> =>
  unwrap(apiClient.post<unknown>(`/research/${researchId}/invites/${inviteId}/resend`)).then((response) => normalizeInvite(researchId, response));

export const acceptInvite = (payload: { token: string; inviteId?: string }): Promise<TeamMemberDto> =>
  unwrap(apiClient.post<unknown>('/research/invites/accept', payload)).then((response) => normalizeMember('', response));

export const updateMemberRole = (
  researchId: string,
  memberId: string,
  payload: UpdateMemberRoleDto,
): Promise<TeamMemberDto> =>
  unwrap(apiClient.put<unknown>(`/research/${researchId}/members/${memberId}/role`, payload)).then((response) => normalizeMember(researchId, response));

export const removeMember = (researchId: string, memberId: string): Promise<MessageResponseDto> =>
  unwrap(apiClient.delete<unknown>(`/research/${researchId}/members/${memberId}`)).then((response) => toMessageResponse(response, 'Member removed.'));

const normalizeUser = (value: unknown): UserDto => {
  const user = isRecord(value) ? value : {};
  const firstName = toStringValue(user.firstName, '');
  const lastName = toStringValue(user.lastName, '');
  const name = toStringValue(user.name, [firstName, lastName].filter(Boolean).join(' '));

  return {
    id: toStringValue(user.id ?? user.userId),
    email: toStringValue(user.email),
    tier: 'free',
    firstName,
    lastName,
    name,
  };
};

const normalizeMember = (researchId: string, value: unknown): TeamMemberDto => {
  const member = isRecord(value) ? value : {};
  const user = normalizeUser(member.user ?? member);

  return {
    researchId: toStringValue(member.researchId, researchId),
    userId: toStringValue(member.userId ?? user.id),
    user,
    role: toStringValue(member.role, 'viewer') as TeamMemberDto['role'],
    joinedAt: toStringValue(member.joinedAt, ''),
    invitedBy: typeof member.invitedBy === 'string' ? member.invitedBy : null,
  };
};

const normalizeInvite = (researchId: string, value: unknown): InviteDto => {
  const invite = isRecord(value) ? value : {};

  return {
    id: toStringValue(invite.id ?? invite.inviteId),
    researchId: toStringValue(invite.researchId, researchId),
    email: toStringValue(invite.email),
    role: toStringValue(invite.role, 'viewer') as InviteDto['role'],
    status: toStringValue(invite.status, 'pending') as InviteDto['status'],
    token: toStringValue(invite.token, ''),
    invitedBy: normalizeUser(invite.invitedBy),
    expiresAt: toStringValue(invite.expiresAt, ''),
    createdAt: toStringValue(invite.createdAt, ''),
  };
};
