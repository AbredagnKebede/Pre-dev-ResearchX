import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export enum MonitoringFrequency {
  DAILY = 'daily',
  WEEKLY = 'weekly',
  MONTHLY = 'monthly',
}

export enum MonitoringSeverity {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  CRITICAL = 'critical',
}

export class MonitoringAlertThresholdsDto {
  @IsOptional()
  @IsBoolean()
  low?: boolean;

  @IsOptional()
  @IsBoolean()
  medium?: boolean;

  @IsOptional()
  @IsBoolean()
  high?: boolean;

  @IsOptional()
  @IsBoolean()
  critical?: boolean;
}

export class MonitoringConfigDto {
  @IsArray()
  @ArrayMaxSize(25)
  @IsUrl({ require_protocol: true, protocols: ['https'] }, { each: true })
  competitors!: string[];

  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : value,
  )
  keywords!: string[];

  @IsArray()
  @ArrayMaxSize(25)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : value,
  )
  regulatory_jurisdictions!: string[];

  @ValidateNested()
  @Type(() => MonitoringAlertThresholdsDto)
  alert_thresholds!: MonitoringAlertThresholdsDto;

  @IsEnum(MonitoringFrequency)
  frequency!: MonitoringFrequency;
}

export class UpdateMonitoringPreferencesDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @IsUrl({ require_protocol: true, protocols: ['https'] }, { each: true })
  competitors?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : value,
  )
  keywords?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : value,
  )
  regulatory_jurisdictions?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => MonitoringAlertThresholdsDto)
  alert_thresholds?: MonitoringAlertThresholdsDto;

  @IsOptional()
  @IsEnum(MonitoringFrequency)
  frequency?: MonitoringFrequency;
}

export class MonitoringAlertsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @IsEnum(MonitoringSeverity)
  severity?: MonitoringSeverity;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value;
  })
  @IsBoolean()
  isRead?: boolean;
}

export class MonitoringAlertDto {
  id!: string;
  alertType!: string;
  title!: string;
  description?: string;
  sourceUrl?: string;
  severity!: MonitoringSeverity;
  fingerprint?: string;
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
