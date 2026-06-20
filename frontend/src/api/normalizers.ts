export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const extractArray = <T>(value: unknown, keys: string[] = []): T[] => {
  if (Array.isArray(value)) {
    return value as T[];
  }

  if (!isRecord(value)) {
    return [];
  }

  for (const key of keys) {
    const nested = value[key];

    if (Array.isArray(nested)) {
      return nested as T[];
    }
  }

  if (Array.isArray(value.items)) {
    return value.items as T[];
  }

  if (Array.isArray(value.data)) {
    return value.data as T[];
  }

  if (isRecord(value.data)) {
    return extractArray<T>(value.data, keys);
  }

  return [];
};

export const toStringValue = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

export const toNumberValue = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export const toBooleanValue = (value: unknown, fallback = false): boolean =>
  typeof value === 'boolean' ? value : fallback;

export const toIsoString = (value: unknown, fallback = new Date().toISOString()): string => {
  if (value instanceof Date) {
    return value.toISOString();
  }

  return typeof value === 'string' ? value : fallback;
};

export const toMessageResponse = (value: unknown, fallback = 'Done.'): { message: string } => {
  if (isRecord(value) && typeof value.message === 'string') {
    return { message: value.message };
  }

  return { message: fallback };
};
