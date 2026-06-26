import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as commentsApi from '../api/comments';
import {
  createCommentSchema,
  updateCommentSchema,
  type CreateCommentDto,
  type UpdateCommentDto,
} from '../schemas/comments';

const commentKeys = {
  list: (researchId: string) => ['comments', researchId] as const,
};

export const useCommentForm = () =>
  useForm<CreateCommentDto>({
    resolver: zodResolver(createCommentSchema),
    defaultValues: { content: '', sectionName: undefined, parentCommentId: undefined },
  });

export const useUpdateCommentForm = () =>
  useForm<UpdateCommentDto>({
    resolver: zodResolver(updateCommentSchema),
    defaultValues: { content: '', isResolved: false },
  });

export const useComments = (researchId: string | undefined) =>
  useQuery({
    queryKey: commentKeys.list(researchId ?? ''),
    queryFn: () => commentsApi.listComments(researchId ?? ''),
    enabled: Boolean(researchId),
  });

export const useCreateComment = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateCommentDto) => commentsApi.createComment(researchId, payload),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: commentKeys.list(researchId) }),
  });
};

export const useUpdateComment = (researchId: string, commentId?: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, payload }: { id?: string; payload: UpdateCommentDto }) => {
      const targetId = id ?? commentId;

      if (!targetId) {
        throw new Error('Missing comment id.');
      }

      return commentsApi.updateComment(researchId, targetId, payload);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: commentKeys.list(researchId) }),
  });
};

export const useDeleteComment = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (commentId: string) => commentsApi.deleteComment(researchId, commentId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: commentKeys.list(researchId) }),
  });
};
