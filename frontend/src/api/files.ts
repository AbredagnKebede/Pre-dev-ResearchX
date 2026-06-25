import { apiClient, unwrap } from './client';
import { isRecord, toNumberValue, toStringValue } from './normalizers';
import type { CompleteUploadRequestDto, PresignUploadRequestDto } from '../schemas/files';
import type { FileDto, FileUploadCompleteDto, FileUploadPresignDto } from '../types';

export const presignUpload = (payload: PresignUploadRequestDto): Promise<FileUploadPresignDto> =>
  unwrap(apiClient.post<unknown>('/files/presign-upload', payload)).then((response) => {
    const item = isRecord(response) ? response : {};
    const uploadFields = isRecord(item.uploadFields)
      ? Object.fromEntries(Object.entries(item.uploadFields).map(([key, value]) => [key, String(value)]))
      : undefined;

    return {
      attachmentId: toStringValue(item.attachmentId),
      uploadMethod: toStringValue(item.uploadMethod, 'POST') as FileUploadPresignDto['uploadMethod'],
      uploadUrl: toStringValue(item.uploadUrl),
      uploadFields,
      headers: {},
      expiresIn: toNumberValue(item.expiresIn),
    };
  });

export const completeUpload = (payload: CompleteUploadRequestDto): Promise<FileUploadCompleteDto> =>
  unwrap(apiClient.post<unknown>('/files/complete-upload', payload)).then((response) => {
    const item = isRecord(response) ? response : {};

    return {
      attachmentId: toStringValue(item.attachmentId),
      status: 'completed',
    };
  });

export const getFile = (attachmentId: string, includeDownloadUrl = true): Promise<FileDto> =>
  unwrap(apiClient.get<unknown>(`/files/${attachmentId}`, { params: { includeDownloadUrl } })).then((response) => {
    const item = isRecord(response) ? response : {};

    return {
      id: toStringValue(item.id ?? item.attachmentId, attachmentId),
      researchId: toStringValue(item.researchId ?? item.researchProjectId, ''),
      kind: typeof item.kind === 'string' ? (item.kind as FileDto['kind']) : undefined,
      status: typeof item.status === 'string' ? (item.status as FileDto['status']) : undefined,
      filename: toStringValue(item.filename ?? item.fileName, 'Attachment'),
      contentType: toStringValue(item.contentType, ''),
      size: toNumberValue(item.size ?? item.sizeBytes),
      url: toStringValue(item.url ?? item.downloadUrl, ''),
      checksum: toStringValue(item.checksum, ''),
      createdBy: toStringValue(item.createdBy, ''),
      downloadExpiresIn: typeof item.downloadExpiresIn === 'number' ? item.downloadExpiresIn : undefined,
      createdAt: toStringValue(item.createdAt, ''),
    };
  });
