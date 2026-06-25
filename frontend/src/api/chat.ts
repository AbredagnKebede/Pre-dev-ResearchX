import { apiClient, unwrap } from './client';
import { extractArray, isRecord, toMessageResponse } from './normalizers';
import type { SendChatMessageDto } from '../schemas/chat';
import type { ChatCitationDto, ChatMessageDto, ChatResponseDto, ChatSourceDto, MessageResponseDto } from '../types';

const normalizeChatMessage = (researchId: string, value: unknown, index: number): ChatMessageDto | null => {
  if (!isRecord(value)) {
    return null;
  }

  const content = String(value.content ?? value.message ?? value.answer ?? '');

  if (!content.trim()) {
    return null;
  }

  const rawRole = String(value.role ?? 'assistant');
  const role: ChatMessageDto['role'] = rawRole === 'user' || rawRole === 'assistant' || rawRole === 'system' ? rawRole : 'assistant';
  const createdAt = value.createdAt instanceof Date ? value.createdAt.toISOString() : String(value.createdAt ?? value.timestamp ?? new Date().toISOString());

  return {
    id: String(value.id ?? `${researchId}-chat-${index}-${createdAt}`),
    researchId: String(value.researchId ?? researchId),
    role,
    content,
    createdAt,
  };
};

const normalizeChatHistory = (researchId: string, value: unknown): ChatMessageDto[] =>
  extractArray<unknown>(value, ['data', 'items', 'messages', 'history'])
    .map((message, index) => normalizeChatMessage(researchId, message, index))
    .filter((message): message is ChatMessageDto => Boolean(message))
    .sort((first, second) => Date.parse(first.createdAt) - Date.parse(second.createdAt));

const normalizeCitation = (value: unknown): ChatCitationDto | null => {
  if (!isRecord(value)) {
    return null;
  }

  return {
    sectionName: String(value.sectionName ?? ''),
    chunkIndex: Number(value.chunkIndex ?? 0),
  };
};

const normalizeSource = (value: unknown): ChatSourceDto | null => {
  if (!isRecord(value)) {
    return null;
  }

  return {
    sectionName: String(value.sectionName ?? ''),
    chunkIndex: Number(value.chunkIndex ?? 0),
    reportVersionId: String(value.reportVersionId ?? ''),
    score: typeof value.score === 'number' ? value.score : undefined,
    preview: String(value.preview ?? ''),
  };
};

const normalizeChatResponse = (value: unknown): ChatResponseDto => {
  const response = isRecord(value) && isRecord(value.data) ? value.data : value;

  if (!isRecord(response)) {
    return {
      message: '',
      citations: [],
      sources: [],
      reportVersionId: '',
    };
  }

  return {
    message: String(response.message ?? response.content ?? response.answer ?? ''),
    citations: extractArray<unknown>(response.citations, ['citations'])
      .map(normalizeCitation)
      .filter((citation): citation is ChatCitationDto => Boolean(citation)),
    sources: extractArray<unknown>(response.sources, ['sources'])
      .map(normalizeSource)
      .filter((source): source is ChatSourceDto => Boolean(source)),
    reportVersionId: String(response.reportVersionId ?? ''),
  };
};

export const sendChatMessage = (researchId: string, payload: SendChatMessageDto): Promise<ChatResponseDto> =>
  unwrap(apiClient.post<unknown>(`/research/${researchId}/chat`, payload)).then(normalizeChatResponse);

export const getChatHistory = (researchId: string): Promise<ChatMessageDto[]> =>
  unwrap(apiClient.get<unknown>(`/research/${researchId}/chat/history`, { params: { page: 1, limit: 50 } })).then((response) =>
    normalizeChatHistory(researchId, response),
  );

export const deleteChatHistory = (researchId: string): Promise<MessageResponseDto> =>
  unwrap(apiClient.delete<unknown>(`/research/${researchId}/chat/history`)).then((response) => toMessageResponse(response, 'Chat history cleared.'));
