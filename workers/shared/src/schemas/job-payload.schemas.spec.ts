import {
  SubmissionJobPayloadSchema,
  TaskJobPayloadSchema,
  SynthesisJobPayloadSchema,
  RefinementJobPayloadSchema,
  PdfJobPayloadSchema,
  EmbeddingsJobPayloadSchema,
  EmailJobPayloadSchema,
  MonitoringScrapeJobPayloadSchema,
  WeeklyDigestJobPayloadSchema,
} from './job-payload.schemas';

const VALID_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const VALID_UUID_2 = 'b2c3d4e5-f6a7-8901-bcde-f12345678901';
const VALID_UUID_3 = 'c3d4e5f6-a7b8-9012-cdef-123456789012';
const INVALID_UUID = 'not-a-uuid';

// ─────────────────────────────────────────────────────────────────────────────
// SubmissionJobPayloadSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('SubmissionJobPayloadSchema', () => {
  const minValid = { research_project_id: VALID_UUID };

  it('accepts minimal valid payload with only research_project_id', () => {
    const result = SubmissionJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ research_project_id: VALID_UUID });
  });

  it('accepts payload with optional job_id', () => {
    const input = { ...minValid, job_id: 'job-abc-123' };
    const result = SubmissionJobPayloadSchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(input);
  });

  it('accepts optional correlation_id', () => {
    const input = { ...minValid, correlation_id: VALID_UUID_2 };
    const result = SubmissionJobPayloadSchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data!.correlation_id).toBe(VALID_UUID_2);
  });

  it('accepts watchdog recovery reasons used by submission replay', () => {
    const result = SubmissionJobPayloadSchema.safeParse({
      ...minValid,
      recovery_reason: 'processing_zero_tasks',
    });

    expect(result.success).toBe(true);
    expect(result.data!.recovery_reason).toBe('processing_zero_tasks');
  });

  it('rejects unknown submission recovery reasons', () => {
    const result = SubmissionJobPayloadSchema.safeParse({
      ...minValid,
      recovery_reason: 'retry_anything',
    });

    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain('recovery_reason');
  });

  it('sets job_id to undefined when omitted', () => {
    const result = SubmissionJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data!.job_id).toBeUndefined();
  });

  it('rejects non-uuid research_project_id', () => {
    const result = SubmissionJobPayloadSchema.safeParse({
      research_project_id: INVALID_UUID,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain('research_project_id');
  });

  it('rejects empty object', () => {
    const result = SubmissionJobPayloadSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('strips unknown extra fields', () => {
    const result = SubmissionJobPayloadSchema.safeParse({
      ...minValid,
      rogue_field: 'should be removed',
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('rogue_field');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// TaskJobPayloadSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('TaskJobPayloadSchema', () => {
  const minValid = {
    research_project_id: VALID_UUID,
    task_row_id: VALID_UUID_2,
    task_id: 'task-001',
    assigned_agent: 'engineering_agent',
  };

  const fullValid = {
    ...minValid,
    job_id: 'job-xyz',
    correlation_id: VALID_UUID,
    task_name: 'Analyze market trends',
    tenant_id: VALID_UUID_3,
    tenant_tier: 'premium',
    queue_priority: 2,
    refinement_version_id: VALID_UUID_3,
  };

  it('accepts minimal required fields', () => {
    const result = TaskJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(minValid);
  });

  it('accepts full payload with all optional fields', () => {
    const result = TaskJobPayloadSchema.safeParse(fullValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(fullValid);
  });

  it('rejects empty assigned_agent string', () => {
    const result = TaskJobPayloadSchema.safeParse({
      ...minValid,
      assigned_agent: '',
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain('assigned_agent');
  });

  it.each([
    ['research_project_id'],
    ['task_row_id'],
    ['task_id'],
    ['assigned_agent'],
  ] as const)('rejects missing required field: %s', (field) => {
    const payload = { ...minValid };
    delete (payload as Record<string, unknown>)[field];
    const result = TaskJobPayloadSchema.safeParse(payload);
    expect(result.success).toBe(false);
  });

  it.each([
    ['research_project_id', INVALID_UUID],
    ['task_row_id', INVALID_UUID],
    ['refinement_version_id', INVALID_UUID],
  ] as const)('rejects invalid UUID for %s', (field, value) => {
    const result = TaskJobPayloadSchema.safeParse({
      ...fullValid,
      [field]: value,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain(field);
  });

  it('task_name defaults to undefined when omitted', () => {
    const result = TaskJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data!.task_name).toBeUndefined();
  });

  it('refinement_version_id defaults to undefined when omitted', () => {
    const result = TaskJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data!.refinement_version_id).toBeUndefined();
  });

  it('accepts optional tenant fairness and queue priority hints', () => {
    const result = TaskJobPayloadSchema.safeParse({
      ...minValid,
      tenant_id: VALID_UUID_3,
      tenant_tier: 'enterprise',
      queue_priority: 1,
    });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      tenant_id: VALID_UUID_3,
      tenant_tier: 'enterprise',
      queue_priority: 1,
    });
  });

  it('strips unknown extra fields', () => {
    const result = TaskJobPayloadSchema.safeParse({
      ...minValid,
      secret: 'nope',
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('secret');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SynthesisJobPayloadSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('SynthesisJobPayloadSchema', () => {
  const minValid = { research_project_id: VALID_UUID };

  const fullValid = {
    ...minValid,
    job_id: 'synth-job-1',
    correlation_id: VALID_UUID_2,
    report_version_number: 3,
    report_version_id: VALID_UUID_2,
    is_refinement: true,
  };

  it('accepts minimal payload with only research_project_id', () => {
    const result = SynthesisJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ research_project_id: VALID_UUID });
  });

  it('accepts full payload with all optional fields', () => {
    const result = SynthesisJobPayloadSchema.safeParse({
      ...fullValid,
      is_degraded: true,
      failed_task_count: 2,
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      is_degraded: true,
      failed_task_count: 2,
    });
  });

  it('rejects negative failed_task_count', () => {
    const result = SynthesisJobPayloadSchema.safeParse({
      ...minValid,
      failed_task_count: -1,
    });
    expect(result.success).toBe(false);
  });

  it('accepts full payload with legacy optional fields', () => {
    const result = SynthesisJobPayloadSchema.safeParse(fullValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(fullValid);
  });

  it('rejects negative report_version_number', () => {
    const result = SynthesisJobPayloadSchema.safeParse({
      ...minValid,
      report_version_number: -1,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain('report_version_number');
  });

  it('rejects zero report_version_number (positive() excludes 0)', () => {
    const result = SynthesisJobPayloadSchema.safeParse({
      ...minValid,
      report_version_number: 0,
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-integer report_version_number', () => {
    const result = SynthesisJobPayloadSchema.safeParse({
      ...minValid,
      report_version_number: 1.5,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain('report_version_number');
  });

  it('rejects non-uuid report_version_id', () => {
    const result = SynthesisJobPayloadSchema.safeParse({
      ...minValid,
      report_version_id: INVALID_UUID,
    });
    expect(result.success).toBe(false);
  });

  it('is_refinement defaults to undefined when omitted', () => {
    const result = SynthesisJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data!.is_refinement).toBeUndefined();
  });

  it('rejects missing research_project_id', () => {
    const result = SynthesisJobPayloadSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('strips unknown extra fields', () => {
    const result = SynthesisJobPayloadSchema.safeParse({
      ...minValid,
      unknown_prop: 42,
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('unknown_prop');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// RefinementJobPayloadSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('RefinementJobPayloadSchema', () => {
  const affectedTask = {
    task_id: 'task-1',
    task_name: 'Research competitors',
    assigned_agent: 'market_intelligence_agent',
  };

  const minValid = {
    research_project_id: VALID_UUID,
    report_version_id: VALID_UUID_2,
    base_report_version_id: VALID_UUID_3,
    sections: [],
    affected_tasks: [affectedTask],
  };

  const fullValid = {
    ...minValid,
    job_id: 'refine-job-1',
    correlation_id: VALID_UUID,
    sections: [{ title: 'Market Analysis' }, { title: 'Financials' }],
    instructions: 'Focus on competitor pricing gaps',
    affected_tasks: [
      affectedTask,
      { ...affectedTask, task_id: 'task-2', original_task_id: 'task-original' },
    ],
  };

  it('accepts minimal valid payload', () => {
    const result = RefinementJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(minValid);
  });

  it('accepts full payload with all optional fields', () => {
    const result = RefinementJobPayloadSchema.safeParse(fullValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(fullValid);
  });

  it('sections can be an empty array', () => {
    const result = RefinementJobPayloadSchema.safeParse({
      ...minValid,
      sections: [],
    });
    expect(result.success).toBe(true);
    expect(result.data!.sections).toEqual([]);
  });

  it('sections accepts heterogeneous unknown items', () => {
    const result = RefinementJobPayloadSchema.safeParse({
      ...minValid,
      sections: ['string-item', 42, { key: 'value' }, null],
    });
    expect(result.success).toBe(true);
    expect(result.data!.sections).toHaveLength(4);
  });

  // z.array() with no .min() allows empty — documenting current behavior
  it('allows empty affected_tasks array (no .min() constraint)', () => {
    const result = RefinementJobPayloadSchema.safeParse({
      ...minValid,
      affected_tasks: [],
    });
    expect(result.success).toBe(true);
    expect(result.data!.affected_tasks).toEqual([]);
  });

  it.each([
    ['research_project_id'],
    ['report_version_id'],
    ['base_report_version_id'],
    ['sections'],
    ['affected_tasks'],
  ] as const)('rejects missing required field: %s', (field) => {
    const payload = { ...minValid };
    delete (payload as Record<string, unknown>)[field];
    const result = RefinementJobPayloadSchema.safeParse(payload);
    expect(result.success).toBe(false);
  });

  it.each([
    ['research_project_id', INVALID_UUID],
    ['report_version_id', INVALID_UUID],
    ['base_report_version_id', INVALID_UUID],
  ] as const)('rejects invalid UUID for %s', (field, value) => {
    const result = RefinementJobPayloadSchema.safeParse({
      ...minValid,
      [field]: value,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain(field);
  });

  it('instructions defaults to undefined when omitted', () => {
    const result = RefinementJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data!.instructions).toBeUndefined();
  });

  it('rejects affected_task entry missing task_id', () => {
    const result = RefinementJobPayloadSchema.safeParse({
      ...minValid,
      affected_tasks: [{ task_name: 'name', assigned_agent: 'agent' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects affected_task entry missing task_name', () => {
    const result = RefinementJobPayloadSchema.safeParse({
      ...minValid,
      affected_tasks: [{ task_id: 'id', assigned_agent: 'agent' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects affected_task entry missing assigned_agent', () => {
    const result = RefinementJobPayloadSchema.safeParse({
      ...minValid,
      affected_tasks: [{ task_id: 'id', task_name: 'name' }],
    });
    expect(result.success).toBe(false);
  });

  it('affected_task original_task_id is optional', () => {
    const result = RefinementJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data!.affected_tasks[0]).not.toHaveProperty('original_task_id');
  });

  it('strips unknown extra fields from top level', () => {
    const result = RefinementJobPayloadSchema.safeParse({
      ...minValid,
      nope: true,
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('nope');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PdfJobPayloadSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('PdfJobPayloadSchema', () => {
  const minValid = {
    research_project_id: VALID_UUID,
    report_version_id: VALID_UUID_2,
  };

  it('accepts valid payload with required fields', () => {
    const result = PdfJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(minValid);
  });

  it('accepts payload with optional job_id', () => {
    const input = { ...minValid, job_id: 'pdf-gen-001' };
    const result = PdfJobPayloadSchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(input);
  });

  it('accepts optional correlation_id', () => {
    const input = { ...minValid, correlation_id: VALID_UUID_3 };
    const result = PdfJobPayloadSchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data!.correlation_id).toBe(VALID_UUID_3);
  });

  it('rejects missing report_version_id', () => {
    const result = PdfJobPayloadSchema.safeParse({
      research_project_id: VALID_UUID,
    });
    expect(result.success).toBe(false);
    expect(
      result.error!.issues.some((i) => i.path.includes('report_version_id')),
    ).toBe(true);
  });

  it('rejects missing research_project_id', () => {
    const result = PdfJobPayloadSchema.safeParse({
      report_version_id: VALID_UUID_2,
    });
    expect(result.success).toBe(false);
  });

  it.each([
    ['research_project_id', INVALID_UUID],
    ['report_version_id', INVALID_UUID],
  ] as const)('rejects non-uuid %s', (field, value) => {
    const result = PdfJobPayloadSchema.safeParse({
      ...minValid,
      [field]: value,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain(field);
  });

  it('strips unknown extra fields', () => {
    const result = PdfJobPayloadSchema.safeParse({
      ...minValid,
      extra_data: { pages: 50 },
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('extra_data');
  });

  it('job_id defaults to undefined when omitted', () => {
    const result = PdfJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data!.job_id).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// EmbeddingsJobPayloadSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('EmbeddingsJobPayloadSchema', () => {
  const minValid = {
    correlationId: VALID_UUID_3,
    researchProjectId: VALID_UUID,
    reportVersionId: VALID_UUID_2,
  };

  it('accepts valid payload with camelCase keys and optional correlationId', () => {
    const result = EmbeddingsJobPayloadSchema.safeParse(minValid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(minValid);
  });

  it('rejects snake_case keys (schema expects camelCase)', () => {
    const result = EmbeddingsJobPayloadSchema.safeParse({
      research_project_id: VALID_UUID,
      report_version_id: VALID_UUID_2,
    });
    expect(result.success).toBe(false);
  });

  it.each([
    ['researchProjectId'],
    ['reportVersionId'],
  ] as const)('rejects missing required field: %s', (field) => {
    const payload = { ...minValid };
    delete (payload as Record<string, unknown>)[field];
    const result = EmbeddingsJobPayloadSchema.safeParse(payload);
    expect(result.success).toBe(false);
  });

  it.each([
    ['researchProjectId', INVALID_UUID],
    ['reportVersionId', INVALID_UUID],
  ] as const)('rejects invalid UUID for %s', (field, value) => {
    const result = EmbeddingsJobPayloadSchema.safeParse({
      ...minValid,
      [field]: value,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path).toContain(field);
  });

  it('has no optional fields — rejects empty object', () => {
    const result = EmbeddingsJobPayloadSchema.safeParse({});
    expect(result.success).toBe(false);
    expect(result.error!.issues).toHaveLength(2);
  });

  it('strips unknown extra fields', () => {
    const result = EmbeddingsJobPayloadSchema.safeParse({
      ...minValid,
      model: 'text-embedding-3-small',
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('model');
  });
});

describe('Step 18 worker payload schemas', () => {
  it('accepts a monitoring scrape job with config and project identifiers only', () => {
    const result = MonitoringScrapeJobPayloadSchema.safeParse({
      researchProjectId: VALID_UUID,
      monitoringConfigId: VALID_UUID_2,
    });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      researchProjectId: VALID_UUID,
      monitoringConfigId: VALID_UUID_2,
    });
  });

  it('rejects stale monitoring jobs that embed full config instead of IDs', () => {
    const result = MonitoringScrapeJobPayloadSchema.safeParse({
      researchProjectId: VALID_UUID,
      monitoringConfig: { frequency: 'daily' },
    });

    expect(result.success).toBe(false);
  });

  it('accepts the global weekly digest job', () => {
    const result = WeeklyDigestJobPayloadSchema.safeParse({ userId: null });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({ userId: null });
  });

  it('accepts monitoring alert email template jobs', () => {
    const result = EmailJobPayloadSchema.safeParse({
      type: 'monitoring_alert',
      userId: VALID_UUID,
      email: 'owner@example.com',
      idempotencyKey: 'monitoring-alert-1',
      data: { alertId: VALID_UUID_2 },
    });

    expect(result.success).toBe(true);
    expect(result.data!.data).toMatchObject({ alertId: VALID_UUID_2 });
  });

  it('rejects email jobs without a real recipient address', () => {
    const result = EmailJobPayloadSchema.safeParse({
      type: 'weekly_digest',
      email: 'not-an-email',
      data: {},
    });

    expect(result.success).toBe(false);
  });
});
