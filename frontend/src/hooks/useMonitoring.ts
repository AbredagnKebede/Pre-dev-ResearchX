import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as monitoringApi from '../api/monitoring';
import { monitoringConfigSchema, type MonitoringConfigDto, type MonitoringConfigPayloadDto } from '../schemas/monitoring';

const monitoringKeys = {
  config: (researchId: string) => ['monitoring', researchId, 'config'] as const,
  alerts: (researchId: string) => ['monitoring', researchId, 'alerts'] as const,
};

export const useMonitoringForm = () =>
  useForm<MonitoringConfigDto>({
    resolver: zodResolver(monitoringConfigSchema),
    defaultValues: monitoringApi.createDefaultMonitoringConfig(),
  });

export const useMonitoringConfig = (researchId: string | undefined) =>
  useQuery({
    queryKey: monitoringKeys.config(researchId ?? ''),
    queryFn: () => monitoringApi.getMonitoringConfig(researchId ?? ''),
    enabled: Boolean(researchId),
  });

export const useMonitoringAlerts = (researchId: string | undefined) =>
  useQuery({
    queryKey: monitoringKeys.alerts(researchId ?? ''),
    queryFn: () => monitoringApi.getMonitoringAlerts(researchId ?? ''),
    enabled: Boolean(researchId),
  });

export const useEnableMonitoring = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: MonitoringConfigPayloadDto) => monitoringApi.enableMonitoring(researchId, payload),
    onSuccess: (config) => queryClient.setQueryData(monitoringKeys.config(researchId), config),
  });
};

export const useUpdateMonitoring = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: Partial<MonitoringConfigPayloadDto>) => monitoringApi.updateMonitoring(researchId, payload),
    onSuccess: (config) => queryClient.setQueryData(monitoringKeys.config(researchId), config),
  });
};

export const useDisableMonitoring = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => monitoringApi.disableMonitoring(researchId),
    onSuccess: () => queryClient.setQueryData(monitoringKeys.config(researchId), monitoringApi.createDefaultMonitoringConfig()),
  });
};

export const useMarkAlertRead = (researchId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (alertId: string) => monitoringApi.markAlertRead(researchId, alertId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: monitoringKeys.alerts(researchId) }),
  });
};
