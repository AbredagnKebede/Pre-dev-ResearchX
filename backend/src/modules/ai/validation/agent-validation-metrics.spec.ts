import { agentValidationMetrics } from './agent-validation-metrics';

describe('agentValidationMetrics', () => {
  beforeEach(() => {
    agentValidationMetrics.resetForTest();
  });

  it('counts zod validation failures keyed by agent and mode', () => {
    agentValidationMetrics.recordZodFailure('market_intel', 'warn');
    agentValidationMetrics.recordZodFailure('market_intel', 'warn');
    agentValidationMetrics.recordZodFailure('market_intel', 'stage_3');

    const snapshot = agentValidationMetrics.snapshot();
    expect(
      snapshot['zod_validation_failed_total{agent="market_intel",mode="warn"}']
    ).toBe(2);
    expect(
      snapshot[
        'zod_validation_failed_total{agent="market_intel",mode="stage_3"}'
      ]
    ).toBe(1);
  });

  it('counts zod-vs-legacy disagreements with both validity flags in the key', () => {
    agentValidationMetrics.recordDisagreement('agent_a', {
      zodValid: true,
      legacyValid: false,
    });

    const snapshot = agentValidationMetrics.snapshot();
    expect(
      snapshot[
        'zod_vs_validateResponse_disagreement_total{agent="agent_a",zod_valid="true",legacy_valid="false"}'
      ]
    ).toBe(1);
  });

  it('accumulates coverage gaps by the missing count, not by occurrence', () => {
    agentValidationMetrics.recordCoverageGap('before_repair', 3);
    agentValidationMetrics.recordCoverageGap('before_repair', 2);
    agentValidationMetrics.recordCoverageGap('after_repair', 1);

    const snapshot = agentValidationMetrics.snapshot();
    expect(snapshot['coverage_gap_total{stage="before_repair"}']).toBe(5);
    expect(snapshot['coverage_gap_total{stage="after_repair"}']).toBe(1);
  });

  it('counts agent skew warnings per agent', () => {
    agentValidationMetrics.recordAgentSkew('backup_agent', 0.73);
    agentValidationMetrics.recordAgentSkew('backup_agent', 0.81);

    const snapshot = agentValidationMetrics.snapshot();
    expect(snapshot['agent_skew_warning_total{agent="backup_agent"}']).toBe(2);
  });

  it('counts unauthorized PM agent rewrites keyed by agent, replacement, and tier', () => {
    agentValidationMetrics.recordUnauthorizedPmAgent(
      'ghost_agent',
      'market_intel',
      'pro'
    );

    const snapshot = agentValidationMetrics.snapshot();
    expect(
      snapshot[
        'pm_unauthorized_agent_total{agent="ghost_agent",replacement="market_intel",tier="pro"}'
      ]
    ).toBe(1);
  });

  it('returns an isolated snapshot that does not mutate internal state', () => {
    agentValidationMetrics.recordZodFailure('a', 'warn');
    const snapshot = agentValidationMetrics.snapshot();
    snapshot['zod_validation_failed_total{agent="a",mode="warn"}'] = 999;

    expect(
      agentValidationMetrics.snapshot()[
        'zod_validation_failed_total{agent="a",mode="warn"}'
      ]
    ).toBe(1);
  });

  it('resets all counters for test isolation', () => {
    agentValidationMetrics.recordZodFailure('a', 'warn');
    agentValidationMetrics.resetForTest();
    expect(agentValidationMetrics.snapshot()).toEqual({});
  });
});
