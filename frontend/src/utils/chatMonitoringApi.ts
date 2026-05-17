import api from './api';
import {
  ChatMessage,
  ChatResponse,
  MonitoringAlert,
  MonitoringConfigInput,
  MonitoringConfigResponse,
  MonitoringSeverity,
  PaginatedResponse,
} from './types';

export async function sendChatMessage(projectId: string, message: string): Promise<ChatResponse> {
  const response = await api.post<ChatResponse>(`/research/${projectId}/chat`, { message });
  return response.data;
}

export async function getChatHistory(
  projectId: string,
  page = 1,
  limit = 50,
): Promise<PaginatedResponse<ChatMessage>> {
  const response = await api.get<PaginatedResponse<ChatMessage>>(
    `/research/${projectId}/chat/history`,
    { params: { page, limit } },
  );
  return response.data;
}

export async function clearChatHistory(projectId: string): Promise<void> {
  await api.delete(`/research/${projectId}/chat/history`);
}

export async function enableMonitoring(
  projectId: string,
  config: MonitoringConfigInput,
): Promise<MonitoringConfigResponse> {
  const response = await api.post<MonitoringConfigResponse>(
    `/research/${projectId}/monitoring/enable`,
    config,
  );
  return response.data;
}

export async function updateMonitoringPreferences(
  projectId: string,
  config: Partial<MonitoringConfigInput>,
): Promise<MonitoringConfigResponse> {
  const response = await api.put<MonitoringConfigResponse>(
    `/research/${projectId}/monitoring/preferences`,
    config,
  );
  return response.data;
}

export async function disableMonitoring(projectId: string): Promise<void> {
  await api.delete(`/research/${projectId}/monitoring/disable`);
}

export async function getMonitoringAlerts(
  projectId: string,
  params: {
    page?: number;
    limit?: number;
    severity?: MonitoringSeverity | '';
    isRead?: boolean | '';
  },
): Promise<PaginatedResponse<MonitoringAlert>> {
  const response = await api.get<PaginatedResponse<MonitoringAlert>>(
    `/research/${projectId}/monitoring/alerts`,
    { params },
  );
  return response.data;
}

export async function markMonitoringAlertRead(
  projectId: string,
  alertId: string,
): Promise<void> {
  await api.put(`/research/${projectId}/monitoring/alerts/${alertId}/read`);
}
