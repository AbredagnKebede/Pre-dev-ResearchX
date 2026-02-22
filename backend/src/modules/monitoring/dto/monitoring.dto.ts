export class MonitoringConfigDto {
  competitors!: string[];
  keywords!: string[];
  regulatory_jurisdictions!: string[];
  alert_thresholds!: {
    low?: boolean;
    medium?: boolean;
    high?: boolean;
    critical?: boolean;
  };
  frequency!: 'daily' | 'weekly' | 'monthly';
}

export class MonitoringAlertDto {
  id!: string;
  alertType!: string;
  title!: string;
  description?: string;
  sourceUrl?: string;
  severity!: 'low' | 'medium' | 'high' | 'critical';
  isRead!: boolean;
  createdAt!: Date;
}

export class PaginatedAlertsDto {
  data!: MonitoringAlertDto[];
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
