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
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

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
    Array.isArray(value)
      ? value.map(item => String(item).trim()).filter(Boolean)
      : value
  )
  keywords!: string[];

  @IsArray()
  @ArrayMaxSize(25)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  @Transform(({ value }) =>
    Array.isArray(value)
      ? value.map(item => String(item).trim()).filter(Boolean)
      : value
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
    Array.isArray(value)
      ? value.map(item => String(item).trim()).filter(Boolean)
      : value
  )
  keywords?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  @Transform(({ value }) =>
    Array.isArray(value)
      ? value.map(item => String(item).trim()).filter(Boolean)
      : value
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
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'competitor_change' })
  alertType!: string;

  @ApiProperty({ example: 'Competitor pricing update detected' })
  title!: string;

  @ApiPropertyOptional({ example: 'Details about the detected change' })
  description?: string;

  @ApiPropertyOptional({ example: 'https://example.com/news' })
  sourceUrl?: string;

  @ApiProperty({ enum: MonitoringSeverity, example: MonitoringSeverity.MEDIUM })
  severity!: MonitoringSeverity;

  @ApiPropertyOptional({ example: 'fingerprint-hash' })
  fingerprint?: string;

  @ApiProperty({ example: false })
  isRead!: boolean;

  @ApiProperty({ example: '2024-01-15T10:30:00Z' })
  createdAt!: Date;
}

export class PaginatedAlertsDto {
  @ApiProperty({ type: [MonitoringAlertDto] })
  data!: MonitoringAlertDto[];

  @ApiProperty({
    type: 'object',
    properties: {
      page: { type: 'number', example: 1 },
      limit: { type: 'number', example: 20 },
      total: { type: 'number', example: 5 },
      totalPages: { type: 'number', example: 1 },
    },
  })
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class MonitoringConfigPayloadDto {
  @ApiProperty({ type: [String], example: ['https://competitor.example.com'] })
  competitors!: string[];

  @ApiProperty({ type: [String], example: ['AI compliance'] })
  keywords!: string[];

  @ApiProperty({ type: [String], example: ['EU'] })
  regulatory_jurisdictions!: string[];

  @ApiProperty({ type: MonitoringAlertThresholdsDto })
  alert_thresholds!: MonitoringAlertThresholdsDto;

  @ApiProperty({
    enum: MonitoringFrequency,
    example: MonitoringFrequency.DAILY,
  })
  frequency!: MonitoringFrequency;

  @ApiPropertyOptional({ example: '2024-01-15T10:30:00Z' })
  last_scrape_at?: string | null;
}

export class MonitoringConfigResponseDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'uuid' })
  researchProjectId!: string;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiProperty({ type: MonitoringConfigPayloadDto })
  config!: MonitoringConfigPayloadDto;

  @ApiProperty({ example: '2024-01-01T00:00:00Z' })
  createdAt!: Date;

  @ApiProperty({ example: '2024-01-15T10:30:00Z' })
  updatedAt!: Date;
}

export class MonitoringSuccessResponseDto {
  @ApiProperty({ example: true })
  success!: true;
}
