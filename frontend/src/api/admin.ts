import { apiClient, unwrap } from './client';
import { extractArray, isRecord, toNumberValue, toStringValue } from './normalizers';
import type { DeadLetterDto, LlmKeyPoolKeyDto, LlmKeyPoolProviderDto, PaginatedResponse } from '../types';

export interface DeadLetterListParams {
  offset?: number;
  limit?: number;
  status?: string;
  queue?: string;
}

export const listDeadLetters = (
  params?: DeadLetterListParams,
): Promise<PaginatedResponse<DeadLetterDto>> =>
  unwrap(apiClient.get<unknown>('/admin/dead-letter', { params })).then((response) => {
    const items = extractArray<unknown>(response, ['items', 'data', 'deadLetters']).map(normalizeDeadLetter);
    const record = isRecord(response) ? response : {};

    return {
      items,
      page: Math.floor((params?.offset ?? 0) / (params?.limit ?? 20)) + 1,
      pageSize: params?.limit ?? items.length,
      total: toNumberValue(record.total ?? record.totalCount, items.length),
      totalPages: toNumberValue(record.totalPages, 1),
    };
  });

export const getDeadLetter = (id: string): Promise<DeadLetterDto> =>
  unwrap(apiClient.get<unknown>(`/admin/dead-letter/${id}`)).then(normalizeDeadLetter);

export const replayDeadLetter = (id: string): Promise<DeadLetterDto> =>
  unwrap(apiClient.post<unknown>(`/admin/dead-letter/${id}/replay`)).then(normalizeDeadLetter);

export const listLlmKeyPools = (): Promise<LlmKeyPoolProviderDto[]> =>
  unwrap(apiClient.get<unknown>('/admin/llm/keys')).then(normalizeLlmKeyPools);

export const getLlmKeyPoolProvider = (provider: string): Promise<LlmKeyPoolProviderDto> =>
  unwrap(apiClient.get<unknown>(`/admin/llm/keys/${provider}`)).then((response) => normalizeLlmProvider(response, provider));

export const restoreLlmKey = (provider: string, keyId: string): Promise<LlmKeyPoolProviderDto> =>
  unwrap(apiClient.post<unknown>(`/admin/llm/keys/${provider}/${keyId}/restore`)).then((response) =>
    normalizeLlmProvider(response, provider),
  );

const normalizeDeadLetter = (value: unknown): DeadLetterDto => {
  const item = isRecord(value) ? value : {};

  return {
    id: toStringValue(item.id),
    queue: toStringValue(item.queue ?? item.queueName),
    payload: isRecord(item.payload) ? item.payload : {},
    error: toStringValue(item.error ?? item.errorMessage),
    status: toStringValue(item.status, 'pending') as DeadLetterDto['status'],
    attempts: toNumberValue(item.attempts ?? item.attemptCount),
    createdAt: toStringValue(item.createdAt, ''),
    updatedAt: toStringValue(item.updatedAt, ''),
  };
};

const normalizeLlmKeyPools = (value: unknown): LlmKeyPoolProviderDto[] => {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeLlmProvider(item));
  }

  if (!isRecord(value)) {
    return [];
  }

  const nestedProviders =
    extractArray<unknown>(value, ['providers', 'data', 'items']).map((item) => normalizeLlmProvider(item));

  if (nestedProviders.length > 0) {
    return nestedProviders;
  }

  return Object.entries(value)
    .filter(([, providerValue]) => isRecord(providerValue))
    .map(([provider, providerValue]) => normalizeLlmProvider(providerValue, provider));
};

const normalizeLlmProvider = (value: unknown, fallbackProvider = ''): LlmKeyPoolProviderDto => {
  const item = isRecord(value) && isRecord(value.data) ? value.data : value;
  const provider = isRecord(item) ? item : {};
  const providerName = toStringValue(provider.provider ?? provider.name, fallbackProvider || 'provider');
  const keys = extractArray<unknown>(provider, ['keys', 'keyDetails', 'items', 'entries']).map((key) => normalizeLlmKey(key));

  return {
    provider: providerName,
    status: toStringValue(provider.status, ''),
    availableKeys: optionalNumber(provider.availableKeys ?? provider.available ?? provider.availableCount),
    totalKeys: optionalNumber(provider.totalKeys ?? provider.total ?? provider.keyCount),
    keys,
    raw: provider,
  };
};

const normalizeLlmKey = (value: unknown): LlmKeyPoolKeyDto => {
  const key = isRecord(value) ? value : {};

  return {
    keyId: toStringValue(key.keyId ?? key.id ?? key.key_id ?? key.fingerprint ?? key.name, 'unknown'),
    status: toStringValue(key.status, ''),
    model: toStringValue(key.model ?? key.defaultModel, ''),
    rpmLimit: optionalNumber(key.rpmLimit ?? key.rpm ?? key.limit),
    remaining: optionalNumber(key.remaining ?? key.remainingRequests),
    resetAt: toStringValue(key.resetAt ?? key.resetsAt, ''),
    lastUsedAt: toStringValue(key.lastUsedAt, ''),
    lastError: toStringValue(key.lastError ?? key.error, ''),
    raw: key,
  };
};

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
