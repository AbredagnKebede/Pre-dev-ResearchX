import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as chatApi from '../api/chat';
import { sendChatMessageSchema, type SendChatMessageDto } from '../schemas/chat';
import type { ChatMessageDto } from '../types';

const chatKeys = {
  history: (researchId: string) => ['chat', researchId, 'history'] as const,
};

export const useChatMessageForm = () =>
  useForm<SendChatMessageDto>({
    resolver: zodResolver(sendChatMessageSchema),
    defaultValues: { message: '' },
  });

export const useChatHistory = (researchId: string | undefined) =>
  useQuery({
    queryKey: chatKeys.history(researchId ?? ''),
    queryFn: () => chatApi.getChatHistory(researchId ?? ''),
    enabled: Boolean(researchId),
  });

export const useSendMessage = (researchId: string) => {
  const queryClient = useQueryClient();
  const queryKey = chatKeys.history(researchId);

  return useMutation({
    mutationFn: (payload: SendChatMessageDto) => chatApi.sendChatMessage(researchId, payload),
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey });

      const previousMessages = queryClient.getQueryData<ChatMessageDto[]>(queryKey);
      const createdAt = new Date().toISOString();
      const optimisticUserId = `optimistic-user-${createdAt}`;

      queryClient.setQueryData<ChatMessageDto[]>(queryKey, (current = []) => [
        ...current,
        {
          id: optimisticUserId,
          researchId,
          role: 'user',
          content: payload.message,
          createdAt,
        },
      ]);

      return { previousMessages, optimisticUserId };
    },
    onError: (_error, _payload, context) => {
      queryClient.setQueryData(queryKey, context?.previousMessages ?? []);
    },
    onSuccess: (response, payload, context) => {
      const createdAt = new Date().toISOString();

      queryClient.setQueryData<ChatMessageDto[]>(queryKey, (current = []) => {
        const hasOptimisticUser = current.some((message) => message.id === context?.optimisticUserId);
        const messages = hasOptimisticUser
          ? current
          : [
              ...current,
              {
                id: `user-${createdAt}`,
                researchId,
                role: 'user',
                content: payload.message,
                createdAt,
              } satisfies ChatMessageDto,
            ];

        if (!response.message.trim()) {
          return messages;
        }

        return [
          ...messages,
          {
            id: `assistant-${createdAt}`,
            researchId,
            role: 'assistant',
            content: response.message,
            createdAt,
          },
        ];
      });

      void queryClient.invalidateQueries({ queryKey });
    },
  });
};

export const useDeleteChatHistory = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => chatApi.deleteChatHistory(researchId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: chatKeys.history(researchId) }),
  });
};
