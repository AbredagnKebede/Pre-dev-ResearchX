import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as researchApi from '../api/research';
import {
  refineResearchSchema,
  rollbackResearchSchema,
  type RefineResearchDto,
  type RollbackResearchDto,
} from '../schemas/research';
import { researchKeys } from './useResearch';

export const useRefineForm = () =>
  useForm<RefineResearchDto>({
    resolver: zodResolver(refineResearchSchema),
    defaultValues: { instructions: '', sections: [] },
  });

export const useRollbackForm = () =>
  useForm<RollbackResearchDto>({
    resolver: zodResolver(rollbackResearchSchema),
    defaultValues: { targetVersionId: undefined, targetVersionNumber: undefined },
  });

export const useRefineResearch = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: RefineResearchDto) => researchApi.refineResearch(researchId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: researchKeys.detail(researchId) });
      void queryClient.invalidateQueries({ queryKey: researchKeys.sections(researchId) });
    },
  });
};

export const useRollbackResearch = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: RollbackResearchDto) => researchApi.rollbackResearch(researchId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: researchKeys.detail(researchId) });
      void queryClient.invalidateQueries({ queryKey: researchKeys.versions(researchId) });
      void queryClient.invalidateQueries({ queryKey: researchKeys.sections(researchId) });
    },
  });
};

export const useRetryPdf = (researchId: string) =>
  useMutation({ mutationFn: () => researchApi.retryPdf(researchId) });

export const useRetryTask = (researchId: string) =>
  useMutation({ mutationFn: (taskRowId: string) => researchApi.retryTaskById(researchId, taskRowId) });
