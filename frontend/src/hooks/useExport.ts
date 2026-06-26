import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as researchApi from '../api/research';
import { exportResearchSchema, type ExportResearchDto } from '../schemas/research';

export const useExportForm = () =>
  useForm<ExportResearchDto>({
    resolver: zodResolver(exportResearchSchema),
    defaultValues: { format: 'docx', versionNumber: undefined },
  });

export const useExportResearch = (researchId: string) =>
  useMutation({
    mutationFn: (payload: ExportResearchDto) => researchApi.exportResearch(researchId, payload),
  });

export const useDownloadPdf = (researchId: string) =>
  useMutation({
    mutationFn: () => researchApi.downloadPdf(researchId),
  });

export const useExportDownloadUrl = (researchId: string) =>
  useMutation({
    mutationFn: (exportId: string) => researchApi.getExportDownload(researchId, exportId),
  });
