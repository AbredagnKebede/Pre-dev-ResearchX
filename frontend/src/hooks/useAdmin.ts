import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as adminApi from '../api/admin';

const adminKeys = {
  deadLetters: (params?: adminApi.DeadLetterListParams) => ['admin', 'dead-letter', params] as const,
  deadLetter: (id: string) => ['admin', 'dead-letter', id] as const,
  llmKeyPools: ['admin', 'llm', 'keys'] as const,
  llmKeyPoolProvider: (provider: string) => ['admin', 'llm', 'keys', provider] as const,
};

export const useDeadLetters = (params?: adminApi.DeadLetterListParams) =>
  useQuery({
    queryKey: adminKeys.deadLetters(params),
    queryFn: () => adminApi.listDeadLetters(params),
  });

export const useDeadLetter = (id: string | undefined) =>
  useQuery({
    queryKey: adminKeys.deadLetter(id ?? ''),
    queryFn: () => adminApi.getDeadLetter(id ?? ''),
    enabled: Boolean(id),
  });

export const useReplayDeadLetter = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: adminApi.replayDeadLetter,
    onSuccess: (deadLetter) => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.deadLetter(deadLetter.id) });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'dead-letter'] });
    },
  });
};

export const useLlmKeyPools = () =>
  useQuery({
    queryKey: adminKeys.llmKeyPools,
    queryFn: adminApi.listLlmKeyPools,
  });

export const useLlmKeyPoolProvider = (provider: string | undefined) =>
  useQuery({
    queryKey: adminKeys.llmKeyPoolProvider(provider ?? ''),
    queryFn: () => adminApi.getLlmKeyPoolProvider(provider ?? ''),
    enabled: Boolean(provider),
  });

export const useRestoreLlmKey = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ provider, keyId }: { provider: string; keyId: string }) => adminApi.restoreLlmKey(provider, keyId),
    onSuccess: (provider) => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.llmKeyPools });
      void queryClient.invalidateQueries({ queryKey: adminKeys.llmKeyPoolProvider(provider.provider) });
    },
  });
};
