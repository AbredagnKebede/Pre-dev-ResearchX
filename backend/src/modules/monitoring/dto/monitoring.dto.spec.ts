import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  MonitoringAlertsQueryDto,
  MonitoringConfigDto,
  MonitoringFrequency,
  MonitoringSeverity,
  UpdateMonitoringPreferencesDto,
} from './monitoring.dto';

describe('MonitoringConfigDto transforms', () => {
  it('should_trim_and_drop_empty_keywords_when_transformed', () => {
    const dto = plainToInstance(MonitoringConfigDto, {
      competitors: ['https://example.com'],
      keywords: ['  AI  ', '', '   ', 'compliance'],
      regulatory_jurisdictions: ['  EU '],
      alert_thresholds: {},
      frequency: MonitoringFrequency.DAILY,
    });

    expect(dto.keywords).toEqual(['AI', 'compliance']);
    expect(dto.regulatory_jurisdictions).toEqual(['EU']);
  });

  it('should_leave_non_array_keyword_inputs_untouched_when_transformed', () => {
    const dto = plainToInstance(MonitoringConfigDto, {
      competitors: [],
      keywords: 'not-an-array',
      regulatory_jurisdictions: [],
      alert_thresholds: {},
      frequency: MonitoringFrequency.DAILY,
    });

    expect(dto.keywords).toBe('not-an-array');
  });

  it('should_reject_non_https_competitor_urls_when_validated', () => {
    const dto = plainToInstance(MonitoringConfigDto, {
      competitors: ['http://insecure.example.com'],
      keywords: [],
      regulatory_jurisdictions: [],
      alert_thresholds: {},
      frequency: MonitoringFrequency.DAILY,
    });

    expect(validateSync(dto).length).toBeGreaterThan(0);
  });
});

describe('UpdateMonitoringPreferencesDto transforms', () => {
  it('should_trim_and_drop_empty_optional_keywords_and_jurisdictions_when_transformed', () => {
    const dto = plainToInstance(UpdateMonitoringPreferencesDto, {
      keywords: ['  pricing ', '', '  '],
      regulatory_jurisdictions: ['  US  ', ''],
    });

    expect(dto.keywords).toEqual(['pricing']);
    expect(dto.regulatory_jurisdictions).toEqual(['US']);
  });

  it('should_leave_non_array_optional_inputs_untouched_when_transformed', () => {
    const dto = plainToInstance(UpdateMonitoringPreferencesDto, {
      keywords: 42,
    });

    expect(dto.keywords).toBe(42);
  });

  it('should_validate_an_empty_update_as_passing_when_validated', () => {
    const dto = plainToInstance(UpdateMonitoringPreferencesDto, {});

    expect(validateSync(dto)).toHaveLength(0);
  });
});

describe('MonitoringAlertsQueryDto', () => {
  it('should_coerce_string_query_params_and_apply_defaults_when_transformed', () => {
    const dto = plainToInstance(MonitoringAlertsQueryDto, {});

    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(20);
    expect(validateSync(dto)).toHaveLength(0);
  });

  it('should_coerce_string_true_false_into_boolean_isRead_when_transformed', () => {
    const readTrue = plainToInstance(MonitoringAlertsQueryDto, {
      isRead: 'true',
    });
    const readFalse = plainToInstance(MonitoringAlertsQueryDto, {
      isRead: 'false',
    });

    expect(readTrue.isRead).toBe(true);
    expect(readFalse.isRead).toBe(false);
    expect(validateSync(readTrue)).toHaveLength(0);
    expect(validateSync(readFalse)).toHaveLength(0);
  });

  it('should_leave_unrecognized_isRead_values_for_the_validator_to_reject', () => {
    const dto = plainToInstance(MonitoringAlertsQueryDto, { isRead: 'maybe' });

    expect(validateSync(dto).length).toBeGreaterThan(0);
  });

  it('should_accept_a_valid_severity_filter_when_validated', () => {
    const dto = plainToInstance(MonitoringAlertsQueryDto, {
      severity: MonitoringSeverity.CRITICAL,
    });

    expect(validateSync(dto)).toHaveLength(0);
  });
});
