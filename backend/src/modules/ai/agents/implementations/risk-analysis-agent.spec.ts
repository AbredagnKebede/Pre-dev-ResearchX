import { RiskAnalysisAgent } from './risk-analysis-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('RiskAnalysisAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      RiskAnalysisAgent,
      {
        identified_risks: [
          {
            risk: 'Provider quota exhaustion',
            likelihood: 'medium',
            impact: 'high',
          },
        ],
        risk_probability: {
          summary: 'Quota and quality risk are the main launch risks.',
          high_probability_risks: ['provider rate limits'],
          low_probability_high_impact: ['regulatory restriction'],
          overall_risk_level: 'medium',
        },
        mitigation_strategies: [
          { risk: 'Provider quota exhaustion', strategy: 'Budgeted fallbacks' },
        ],
        contingency_plans: [
          {
            trigger: 'Provider outage',
            plan: 'Pause low-tier jobs',
            actions: ['Throttle queue'],
          },
        ],
        risk_matrix: {
          description: 'Prioritized by likelihood and impact.',
          high_priority: [
            { risk: 'Quota exhaustion', likelihood: 'medium', impact: 'high' },
          ],
        },
      },
      'Risk Analysis'
    );
  });

  it('rejects placeholder-only output instead of manufacturing risk fields', async () => {
    await expectAgentRejectsPlaceholderOutput(RiskAnalysisAgent, {
      identified_risks: [],
      risk_probability: {
        summary: 'Not available',
        high_probability_risks: [],
        low_probability_high_impact: [],
        overall_risk_level: 'Not available',
      },
      risk_matrix: { description: 'Not available', high_priority: [] },
    });
  });
});
