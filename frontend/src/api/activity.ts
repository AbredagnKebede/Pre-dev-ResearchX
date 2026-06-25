import { apiClient, unwrap } from './client';
import { extractArray, isRecord, toStringValue } from './normalizers';
import type { ActivityDto, UserDto } from '../types';

const normalizeUser = (value: unknown): UserDto => {
  const user = isRecord(value) ? value : {};

  return {
    id: toStringValue(user.id),
    email: toStringValue(user.email, 'system@researchx.local'),
    tier: 'free',
    firstName: toStringValue(user.firstName, ''),
    lastName: toStringValue(user.lastName, ''),
    name: toStringValue(user.name, 'System'),
  };
};

const normalizeActivity = (researchId: string, value: unknown): ActivityDto => {
  const item = isRecord(value) ? value : {};

  return {
    id: toStringValue(item.id),
    researchId: toStringValue(item.researchId, researchId),
    actor: normalizeUser(item.actor ?? item.user),
    action: toStringValue(item.action, 'activity'),
    details: isRecord(item.details) ? item.details : {},
    createdAt: toStringValue(item.createdAt, ''),
  };
};

export const getActivity = (researchId: string): Promise<ActivityDto[]> =>
  unwrap(apiClient.get<unknown>(`/research/${researchId}/activity`, { params: { page: 1, limit: 50 } })).then((response) =>
    extractArray<unknown>(response, ['data', 'activity']).map((activity) => normalizeActivity(researchId, activity)),
  );
