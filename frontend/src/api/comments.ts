import { apiClient, unwrap } from './client';
import { extractArray, isRecord, toMessageResponse, toStringValue } from './normalizers';
import type { CreateCommentDto, UpdateCommentDto } from '../schemas/comments';
import type { CommentDto, MessageResponseDto, UserDto } from '../types';

export interface CommentListParams {
  sectionName?: string;
  page?: number;
  limit?: number;
}

const normalizeUser = (value: unknown): UserDto => {
  const user = isRecord(value) ? value : {};

  return {
    id: toStringValue(user.id),
    email: toStringValue(user.email),
    tier: 'free',
    firstName: toStringValue(user.firstName, ''),
    lastName: toStringValue(user.lastName, ''),
    name: toStringValue(user.name, ''),
  };
};

const normalizeComment = (researchId: string, value: unknown): CommentDto => {
  const comment = isRecord(value) ? value : {};

  return {
    id: toStringValue(comment.id ?? comment.commentId),
    researchId: toStringValue(comment.researchId, researchId),
    sectionName: typeof comment.sectionName === 'string' ? comment.sectionName : null,
    parentId: toStringValue(comment.parentId ?? comment.parentCommentId, ''),
    author: normalizeUser(comment.author ?? comment.user),
    body: toStringValue(comment.body ?? comment.content),
    resolved: typeof comment.resolved === 'boolean' ? comment.resolved : Boolean(comment.isResolved),
    createdAt: toStringValue(comment.createdAt, ''),
    updatedAt: toStringValue(comment.updatedAt, ''),
    replies: extractArray<unknown>(comment.replies ?? comment.childComments, ['replies', 'childComments']).map((reply) => normalizeComment(researchId, reply)),
  };
};

export const listComments = (researchId: string, params?: CommentListParams): Promise<CommentDto[]> =>
  unwrap(apiClient.get<unknown>(`/research/${researchId}/comments`, { params: { page: 1, limit: 50, ...params } })).then((response) =>
    extractArray<unknown>(response, ['data', 'comments']).map((comment) => normalizeComment(researchId, comment)),
  );

export const createComment = (researchId: string, payload: CreateCommentDto): Promise<CommentDto> =>
  unwrap(apiClient.post<unknown>(`/research/${researchId}/comments`, payload)).then((response) => normalizeComment(researchId, response));

export const updateComment = (
  researchId: string,
  commentId: string,
  payload: UpdateCommentDto,
): Promise<CommentDto> =>
  unwrap(apiClient.put<unknown>(`/research/${researchId}/comments/${commentId}`, payload)).then((response) => normalizeComment(researchId, response));

export const deleteComment = (researchId: string, commentId: string): Promise<MessageResponseDto> =>
  unwrap(apiClient.delete<unknown>(`/research/${researchId}/comments/${commentId}`)).then((response) => toMessageResponse(response, 'Comment deleted.'));
