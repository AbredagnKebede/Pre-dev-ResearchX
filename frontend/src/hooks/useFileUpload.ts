import { useMutation } from '@tanstack/react-query';
import { completeUpload, getFile, presignUpload } from '../api/files';
import type { FileDto } from '../types';

export interface UploadFileInput {
  file: File;
  researchId: string;
}

export const useFileUpload = () =>
  useMutation<FileDto, Error, UploadFileInput>({
    mutationFn: async ({ file, researchId }) => {
      const presigned = await presignUpload({
        fileName: file.name,
        contentType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        researchProjectId: researchId,
      });

      const uploadBody =
        presigned.uploadMethod === 'POST'
          ? (() => {
              const formData = new FormData();
              Object.entries(presigned.uploadFields ?? {}).forEach(([key, value]) => formData.append(key, value));
              formData.append('file', file);
              return formData;
            })()
          : file;

      const uploadResponse = await fetch(presigned.uploadUrl, {
        method: presigned.uploadMethod ?? 'POST',
        headers: presigned.uploadMethod === 'POST' ? undefined : presigned.headers,
        body: uploadBody,
      });

      if (!uploadResponse.ok) {
        throw new Error(`Upload failed with status ${uploadResponse.status}`);
      }

      const completed = await completeUpload({
        attachmentId: presigned.attachmentId,
      });

      return getFile(completed.attachmentId, true);
    },
  });

export const useFileMetadata = () =>
  useMutation({
    mutationFn: (attachmentId: string) => getFile(attachmentId, true),
  });
