export const DEFAULT_FILES_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const DEFAULT_FILES_UPLOAD_EXPIRES_SECONDS = 900;
export const DEFAULT_FILES_DOWNLOAD_EXPIRES_SECONDS = 3600;
export const DEFAULT_FILES_PENDING_UPLOAD_TTL_SECONDS = 900;
export const DEFAULT_FILES_STALE_CLEANUP_INTERVAL_SECONDS = 3600;
export const DEFAULT_FILES_PRESIGN_RATE_LIMIT = 20;
export const DEFAULT_FILES_PRESIGN_RATE_WINDOW_SECONDS = 60;
export const DEFAULT_FILES_PENDING_UPLOADS_PER_USER = 25;
export const DEFAULT_FILES_PENDING_UPLOADS_PER_PROJECT = 100;

export const USER_UPLOAD_CONTENT_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/xml',
]);

export function readPositiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
