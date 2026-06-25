import { apiClient, unwrap } from './client';
import { extractArray, isRecord, toBooleanValue, toMessageResponse, toStringValue } from './normalizers';
import type { MonitoringConfigDto, MonitoringConfigPayloadDto } from '../schemas/monitoring';
import type { MessageResponseDto, MonitoringAlertDto } from '../types';

const defaultMonitoringPayload = (): MonitoringConfigPayloadDto => ({
  competitors: [],
  keywords: [],
  regulatoryJurisdictions: [],
  alertThresholds: { medium: true, high: true },
  frequency: 'weekly',
  lastScrapeAt: null,
});

export const createDefaultMonitoringConfig = (): MonitoringConfigDto => ({
  enabled: false,
  config: defaultMonitoringPayload(),
});

export const getMonitoringConfig = (researchId: string): Promise<MonitoringConfigDto> =>
  unwrap(apiClient.get<unknown>(`/research/${researchId}/monitoring/preferences`))
    .then((response) => normalizeConfig(response, createDefaultMonitoringConfig()))
    .catch((error: unknown) => {
      if (isNotFoundError(error)) {
        return createDefaultMonitoringConfig();
      }

      throw error;
    });

export interface MonitoringAlertParams {
  severity?: string;
  isRead?: boolean;
  page?: number;
  limit?: number;
}

export const getMonitoringAlerts = (researchId: string, params?: MonitoringAlertParams): Promise<MonitoringAlertDto[]> =>
  unwrap(apiClient.get<unknown>(`/research/${researchId}/monitoring/alerts`, { params: { page: 1, limit: 50, ...params } })).then((response) =>
    extractArray<unknown>(response, ['data', 'alerts']).map((alert) => normalizeAlert(researchId, alert)),
  );

export const enableMonitoring = (
  researchId: string,
  payload: MonitoringConfigPayloadDto,
): Promise<MonitoringConfigDto> =>
  unwrap(apiClient.post<unknown>(`/research/${researchId}/monitoring/enable`, payload)).then((response) => normalizeConfig(response, payload));

export const updateMonitoring = (
  researchId: string,
  payload: Partial<MonitoringConfigPayloadDto>,
): Promise<MonitoringConfigDto> =>
  unwrap(apiClient.put<unknown>(`/research/${researchId}/monitoring/preferences`, payload)).then((response) => normalizeConfig(response));

export const disableMonitoring = (researchId: string): Promise<MessageResponseDto> =>
  unwrap(apiClient.delete<unknown>(`/research/${researchId}/monitoring/disable`)).then((response) => toMessageResponse(response, 'Monitoring disabled.'));

export const markAlertRead = (researchId: string, alertId: string): Promise<MonitoringAlertDto> =>
  unwrap(apiClient.put<unknown>(`/research/${researchId}/monitoring/alerts/${alertId}/read`)).then((response) =>
    normalizeAlert(researchId, isRecord(response) && Object.keys(response).length > 0 ? response : { id: alertId, isRead: true }),
  );

const normalizeConfig = (value: unknown, fallback?: MonitoringConfigDto | MonitoringConfigPayloadDto): MonitoringConfigDto => {
  const item = isRecord(value) ? value : {};
  const rawConfig = isRecord(item.config) ? item.config : item;
  const fallbackConfig = isMonitoringResponse(fallback) ? fallback.config : fallback;
  const fallbackResponse = isMonitoringResponse(fallback) ? fallback : undefined;

  return {
    enabled: toBooleanValue(item.enabled, fallbackResponse?.enabled ?? false),
    id: toStringValue(item.id, fallbackResponse?.id ?? ''),
    researchProjectId: toStringValue(item.researchProjectId, fallbackResponse?.researchProjectId ?? ''),
    config: normalizePayload(rawConfig, fallbackConfig),
    createdAt: toStringValue(item.createdAt, fallbackResponse?.createdAt ?? ''),
    updatedAt: toStringValue(item.updatedAt, fallbackResponse?.updatedAt ?? ''),
  };
};

const isMonitoringResponse = (value: unknown): value is MonitoringConfigDto =>
  isRecord(value) && isRecord(value.config);

const normalizePayload = (value: unknown, fallback = defaultMonitoringPayload()): MonitoringConfigPayloadDto => {
  const config = isRecord(value) ? value : {};
  const alertThresholds = isRecord(config.alertThresholds) ? config.alertThresholds : {};
  const competitors = extractStringArray(config.competitors, fallback.competitors);
  const keywords = extractStringArray(config.keywords, fallback.keywords);
  const regulatoryJurisdictions = extractStringArray(config.regulatoryJurisdictions, fallback.regulatoryJurisdictions);

  return {
    competitors,
    keywords,
    regulatoryJurisdictions,
    alertThresholds: {
      low: typeof alertThresholds.low === 'boolean' ? alertThresholds.low : fallback.alertThresholds.low,
      medium: typeof alertThresholds.medium === 'boolean' ? alertThresholds.medium : fallback.alertThresholds.medium,
      high: typeof alertThresholds.high === 'boolean' ? alertThresholds.high : fallback.alertThresholds.high,
      critical: typeof alertThresholds.critical === 'boolean' ? alertThresholds.critical : fallback.alertThresholds.critical,
    },
    frequency: toStringValue(config.frequency, fallback.frequency) as MonitoringConfigPayloadDto['frequency'],
    lastScrapeAt: typeof config.lastScrapeAt === 'string' ? config.lastScrapeAt : null,
  };
};

const extractStringArray = (value: unknown, fallback: string[]): string[] => {
  if (!Array.isArray(value)) {
    return fallback;
  }

  return value.filter((item): item is string => typeof item === 'string');
};

const isNotFoundError = (error: unknown): boolean => {
  if (!isRecord(error) || !isRecord(error.response)) {
    return false;
  }

  return error.response.status === 404;
};

const normalizeAlert = (researchId: string, value: unknown): MonitoringAlertDto => {
  const alert = isRecord(value) ? value : {};

  return {
    id: toStringValue(alert.id),
    researchId: toStringValue(alert.researchId, researchId),
    message: toStringValue(alert.message ?? alert.title, 'Monitoring alert'),
    url: toStringValue(alert.url ?? alert.sourceUrl, ''),
    severity: toStringValue(alert.severity, 'info') as MonitoringAlertDto['severity'],
    isRead: toBooleanValue(alert.isRead),
    createdAt: toStringValue(alert.createdAt, ''),
  };
};
