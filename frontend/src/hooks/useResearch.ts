import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as researchApi from '../api/research';
import { submitResearchSchema, type SubmitResearchDto } from '../schemas/research';
import type { ResearchStatusDto } from '../types';

export const researchKeys = {
  all: ['research'] as const,
  list: (params?: researchApi.ResearchListParams) => ['research', 'list', params] as const,
  detail: (id: string) => ['research', 'detail', id] as const,
  status: (id: string) => ['research', 'status', id] as const,
  versions: (id: string) => ['research', 'versions', id] as const,
  sections: (id: string, versionId?: string) => ['research', 'sections', id, versionId] as const,
};

export const useSubmitResearchForm = () =>
  useForm<SubmitResearchDto>({
    resolver: zodResolver(submitResearchSchema),
    defaultValues: {
      title: '',
      description: '',
      industry: '',
      targetLocations: [''],
      implementationIntent: '',
      budgetRange: '',
      timelineGoal: '',
      constraints: [''],
    },
  });

export const useResearchList = (params?: researchApi.ResearchListParams) =>
  useQuery({
    queryKey: researchKeys.list(params),
    queryFn: () => researchApi.listResearch(params),
  });

export const useResearchDetail = (id: string | undefined) =>
  useQuery({
    queryKey: researchKeys.detail(id ?? ''),
    queryFn: () => researchApi.getResearch(id ?? ''),
    enabled: Boolean(id),
  });

export const useResearchStatus = (id: string | undefined) =>
  useQuery({
    queryKey: researchKeys.status(id ?? ''),
    queryFn: () => researchApi.getResearchStatus(id ?? ''),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const status = (query.state.data as ResearchStatusDto | undefined)?.status;
      return status === 'queued' || status === 'processing' || status === 'generating' ? 3_000 : false;
    },
  });

export const useResearchVersions = (id: string | undefined) =>
  useQuery({
    queryKey: researchKeys.versions(id ?? ''),
    queryFn: () => researchApi.getResearchVersions(id ?? ''),
    enabled: Boolean(id),
  });

export const useResearchSections = (id: string | undefined, versionId?: string) =>
  useQuery({
    queryKey: researchKeys.sections(id ?? '', versionId),
    queryFn: () => researchApi.getResearchSections(id ?? '', versionId),
    enabled: Boolean(id),
  });

export const useSubmitResearch = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: researchApi.submitResearch,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: researchKeys.all });
    },
  });
};

export const useDeleteResearch = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: researchApi.deleteResearch,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: researchKeys.all });
    },
  });
};
