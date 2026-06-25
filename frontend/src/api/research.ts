import { apiClient, unwrap } from './client';
import { extractArray, isRecord, toMessageResponse, toNumberValue, toStringValue } from './normalizers';
import type {
  ExportResearchDto,
  RefineResearchDto,
  RollbackResearchDto,
  SubmitResearchDto,
} from '../schemas/research';
import type {
  ExportResponseDto,
  ExportFormat,
  MessageResponseDto,
  PaginatedResponse,
  RefineResearchResponseDto,
  ResearchDetailDto,
  ResearchDto,
  ResearchSectionDto,
  ResearchStatusDto,
  ResearchVersionDto,
  RetryPdfResponseDto,
  RetryTaskResponseDto,
  RollbackResponseDto,
} from '../types';

export interface ResearchListParams {
  page?: number;
  pageSize?: number;
  status?: string;
  search?: string;
}

const toResearch = (value: unknown): ResearchDto => {
  const item = isRecord(value) ? value : {};

  return {
    id: toStringValue(item.id),
    title: toStringValue(item.title, 'Untitled research'),
    description: toStringValue(item.description ?? item.summary ?? item.topic, ''),
    topic: toStringValue(item.topic, ''),
    summary: toStringValue(item.summary, ''),
    status: toStringValue(item.status, 'queued') as ResearchDto['status'],
    ownerId: toStringValue(item.ownerId, ''),
    progress: toNumberValue(item.progress, item.status === 'completed' ? 100 : 0),
    currentStage: toStringValue(item.currentStage, ''),
    currentVersionId: toStringValue(item.currentVersionId, ''),
    createdAt: toStringValue(item.createdAt, new Date().toISOString()),
    updatedAt: toStringValue(item.updatedAt, ''),
  };
};

const toResearchList = (
  value: unknown,
  params?: ResearchListParams,
): PaginatedResponse<ResearchDto> => {
  if (Array.isArray(value)) {
    return {
      items: value.map(toResearch),
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? value.length,
      total: value.length,
      totalPages: 1,
    };
  }

  if (!isRecord(value)) {
    return {
      items: [],
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 0,
      total: 0,
      totalPages: 0,
    };
  }

  const nestedData = isRecord(value.data) ? value.data : undefined;
  const meta = isRecord(value.meta) ? value.meta : undefined;
  const items =
    (Array.isArray(value.items) && value.items) ||
    (Array.isArray(value.projects) && value.projects) ||
    (Array.isArray(value.research) && value.research) ||
    (Array.isArray(value.results) && value.results) ||
    (Array.isArray(value.data) && value.data) ||
    (nestedData && Array.isArray(nestedData.items) && nestedData.items) ||
    [];

  return {
    items: items.map(toResearch),
    page: Number(value.page ?? meta?.page ?? nestedData?.page ?? params?.page ?? 1),
    pageSize: Number(value.pageSize ?? meta?.pageSize ?? nestedData?.pageSize ?? params?.pageSize ?? items.length),
    total: Number(value.total ?? meta?.total ?? nestedData?.total ?? items.length),
    totalPages: Number(value.totalPages ?? meta?.totalPages ?? nestedData?.totalPages ?? 1),
  };
};

const normalizeResearchDetail = (value: unknown): ResearchDetailDto => {
  const detail = (isRecord(value) && isRecord(value.data) ? value.data : value) as ResearchDetailDto;
  const normalized = toResearch(detail);

  return {
    ...normalized,
    sections: extractArray<ResearchSectionDto>((detail as { sections?: unknown }).sections, ['availableSections', 'sections']),
    versions: extractArray<ResearchVersionDto>((detail as { versions?: unknown }).versions, ['versions']),
    failedTasks: extractArray((detail as { failedTasks?: unknown }).failedTasks, ['failedTasks', 'tasks']),
    reportContent: isRecord(detail) ? toStringValue(detail.reportContent ?? detail.content, '') : '',
  };
};

const normalizeStatus = (value: unknown): ResearchStatusDto => {
  const status = isRecord(value) && isRecord(value.data) ? value.data : value;
  const item = isRecord(status) ? status : {};

  return {
    id: toStringValue(item.id ?? item.researchId),
    status: toStringValue(item.status, 'queued') as ResearchStatusDto['status'],
    progress: toNumberValue(item.progress, item.status === 'completed' ? 100 : 0),
    currentStage: toStringValue(item.currentStage, ''),
    failedReason: toStringValue(item.failedReason, ''),
    updatedAt: toStringValue(item.updatedAt, ''),
  };
};

const normalizeVersion = (value: unknown): ResearchVersionDto => {
  const item = isRecord(value) ? value : {};

  return {
    id: toStringValue(item.id ?? item.versionId),
    researchId: toStringValue(item.researchId ?? item.researchProjectId),
    version: toNumberValue(item.version ?? item.versionNumber),
    status: toStringValue(item.status, 'generating') as ResearchVersionDto['status'],
    createdAt: toStringValue(item.createdAt, new Date().toISOString()),
    pageCount: typeof item.pageCount === 'number' ? item.pageCount : null,
    fileSizeBytes: typeof item.fileSizeBytes === 'number' ? item.fileSizeBytes : null,
    notes: typeof item.notes === 'string' ? item.notes : null,
    isCurrent: typeof item.isCurrent === 'boolean' ? item.isCurrent : undefined,
  };
};

const normalizeSection = (value: unknown): ResearchSectionDto => {
  const item = isRecord(value) ? value : {};
  const title = toStringValue(item.title ?? item.sectionName, 'Untitled section');

  return {
    id: toStringValue(item.id ?? item.taskId ?? title),
    taskId: toStringValue(item.taskId),
    title,
    order: typeof item.order === 'number' ? item.order : undefined,
    content: toStringValue(item.content, ''),
    assignedAgent: toStringValue(item.assignedAgent, ''),
    completedAt: typeof item.completedAt === 'string' ? item.completedAt : null,
    citations: extractArray(item.citations),
    createdAt: toStringValue(item.createdAt, ''),
    updatedAt: toStringValue(item.updatedAt, ''),
  };
};

const normalizeExport = (value: unknown): ExportResponseDto => {
  const item = isRecord(value) && isRecord(value.data) ? value.data : value;
  const response = isRecord(item) ? item : {};

  return {
    exportId: toStringValue(response.exportId),
    status: toStringValue(response.status, 'queued') as ExportResponseDto['status'],
    estimatedCompletionSeconds: toNumberValue(response.estimatedCompletionSeconds),
    downloadUrl: toStringValue(response.downloadUrl, ''),
    expiresIn: toNumberValue(response.expiresIn),
  };
};

const normalizeRefineResponse = (value: unknown): RefineResearchResponseDto => {
  const item = isRecord(value) && isRecord(value.data) ? value.data : value;
  const response = isRecord(item) ? item : {};

  return {
    refinementId: toStringValue(response.refinementId),
    researchProjectId: toStringValue(response.researchProjectId),
    status: toStringValue(response.status, 'queued') as RefineResearchResponseDto['status'],
    newVersionNumber: toNumberValue(response.newVersionNumber),
    affectedSections: extractArray<string>(response.affectedSections),
    estimatedCompletionSeconds:
      typeof response.estimatedCompletionSeconds === 'number' ? response.estimatedCompletionSeconds : undefined,
  };
};

const normalizeRollbackResponse = (value: unknown): RollbackResponseDto => {
  const item = isRecord(value) && isRecord(value.data) ? value.data : value;
  const response = isRecord(item) ? item : {};

  return {
    versionId: toStringValue(response.versionId),
    versionNumber: toNumberValue(response.versionNumber),
    status: toStringValue(response.status, 'generating') as RollbackResponseDto['status'],
    createdAt: toStringValue(response.createdAt, new Date().toISOString()),
    parentReportVersionId: toStringValue(response.parentReportVersionId),
    researchProjectId: toStringValue(response.researchProjectId),
  };
};

const normalizeRetryPdfResponse = (value: unknown): RetryPdfResponseDto => {
  const item = isRecord(value) && isRecord(value.data) ? value.data : value;
  const response = isRecord(item) ? item : {};

  return {
    researchProjectId: toStringValue(response.researchProjectId),
    reportVersionId: toStringValue(response.reportVersionId),
    versionNumber: toNumberValue(response.versionNumber),
    jobId: toStringValue(response.jobId),
    status: 'queued',
    estimatedCompletionSeconds: toNumberValue(response.estimatedCompletionSeconds),
  };
};

const normalizeRetryTaskResponse = (value: unknown): RetryTaskResponseDto => {
  const item = isRecord(value) && isRecord(value.data) ? value.data : value;
  const response = isRecord(item) ? item : {};

  return {
    researchProjectId: toStringValue(response.researchProjectId),
    taskRowId: toStringValue(response.taskRowId),
    taskName: toStringValue(response.taskName),
    assignedAgent: toStringValue(response.assignedAgent),
    jobId: toStringValue(response.jobId),
    status: toStringValue(response.status, 'queued'),
    attemptNumber: toNumberValue(response.attemptNumber),
  };
};

export const listResearch = (params?: ResearchListParams): Promise<PaginatedResponse<ResearchDto>> =>
  unwrap(apiClient.get<unknown>('/research/list')).then((response) => toResearchList(response, params));

export const submitResearch = (payload: SubmitResearchDto): Promise<ResearchDto> =>
  unwrap(apiClient.post<unknown>('/research/submit', payload)).then(toResearch);

export const getResearch = (id: string): Promise<ResearchDetailDto> =>
  unwrap(apiClient.get<unknown>(`/research/${id}`)).then(normalizeResearchDetail);

export const getResearchStatus = (id: string): Promise<ResearchStatusDto> =>
  unwrap(apiClient.get<unknown>(`/research/${id}/status`)).then(normalizeStatus);

export const getResearchVersions = (id: string): Promise<ResearchVersionDto[]> =>
  unwrap(apiClient.get<unknown>(`/research/${id}/versions`, { params: { page: 1, limit: 50 } })).then((response) =>
    extractArray<unknown>(response, ['data', 'versions']).map(normalizeVersion),
  );

export const getResearchSections = (id: string, versionId?: string): Promise<ResearchSectionDto[]> =>
  unwrap(apiClient.get<unknown>(`/research/${id}/available-sections`)).then((response) => {
    void versionId;
    return extractArray<unknown>(response, ['availableSections', 'sections']).map(normalizeSection);
  });

export const refineResearch = (id: string, payload: RefineResearchDto): Promise<RefineResearchResponseDto> =>
  unwrap(apiClient.post<unknown>(`/research/${id}/refine`, payload)).then(normalizeRefineResponse);

export const rollbackResearch = (id: string, payload: RollbackResearchDto): Promise<RollbackResponseDto> =>
  unwrap(apiClient.post<unknown>(`/research/${id}/rollback`, payload)).then(normalizeRollbackResponse);

export const retryPdf = (id: string): Promise<RetryPdfResponseDto> =>
  unwrap(apiClient.post<unknown>(`/research/${id}/retry-pdf`, {})).then(normalizeRetryPdfResponse);

export const retryTask = (id: string): Promise<MessageResponseDto> =>
  Promise.reject(new Error(`Retry requires a failed task id for research ${id}.`));

export const retryTaskById = (id: string, taskRowId: string): Promise<RetryTaskResponseDto> =>
  unwrap(apiClient.post<unknown>(`/research/${id}/tasks/${taskRowId}/retry`)).then(normalizeRetryTaskResponse);

export const exportResearch = (id: string, payload: ExportResearchDto): Promise<ExportResponseDto> =>
  unwrap(apiClient.post<unknown>(`/research/${id}/export`, payload)).then(normalizeExport);

export const downloadPdf = (id: string): Promise<Blob> =>
  apiClient
    .get<unknown>(`/research/${id}/download`)
    .then((response) => {
      const data = response.data;
      if (isRecord(data) && typeof data.downloadUrl === 'string') {
        return fetch(data.downloadUrl).then((downloadResponse) => {
          if (!downloadResponse.ok) {
            throw new Error(`Download failed with status ${downloadResponse.status}`);
          }

          return downloadResponse.blob();
        });
      }

      throw new Error('Download response did not include a download URL.');
    });

export const getExportDownload = (
  id: string,
  exportId: string,
): Promise<{ downloadUrl: string; expiresIn: number }> =>
  unwrap(apiClient.get<unknown>(`/research/${id}/exports/${exportId}/download`)).then((response) => {
    const item = isRecord(response) ? response : {};
    return {
      downloadUrl: toStringValue(item.downloadUrl),
      expiresIn: toNumberValue(item.expiresIn),
    };
  });

export const deleteResearch = (id: string): Promise<MessageResponseDto> =>
  unwrap(apiClient.delete<unknown>(`/research/${id}`)).then((response) => toMessageResponse(response, 'Research project deleted.'));

export const exportFormatToContract = (format: ExportFormat): 'docx' | 'md' | 'html' => format;
