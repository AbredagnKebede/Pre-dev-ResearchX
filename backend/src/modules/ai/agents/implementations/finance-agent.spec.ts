import { FinanceAgent } from './finance-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('FinanceAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      FinanceAgent,
      {
        startup_costs: {
          initial_investment: '$120,000',
          monthly_operating: '$18,000',
          breakdown: { development: '$70,000', marketing: '$30,000' },
          break_even_months: 14,
        },
        revenue_projections: {
          year_1: '$180,000',
          year_2: '$420,000',
          assumptions: ['Conservative paid conversion'],
        },
        funding_options: [
          {
            type: 'Seed',
            amount_range: '$250k-$500k',
            pros: ['Speed'],
            cons: ['Dilution'],
          },
        ],
        profitability_timeline: '18 months',
        break_even_analysis: {
          break_even_point: '$32,000 MRR',
          break_even_months: 14,
          key_assumptions: ['Churn remains below 4% monthly'],
        },
      },
      'Financial Feasibility Study'
    );
  });

  it('rejects placeholder-only output instead of manufacturing financial fields', async () => {
    await expectAgentRejectsPlaceholderOutput(FinanceAgent, {
      startup_costs: {
        initial_investment: 'Not available',
        monthly_operating: 'Not available',
        break_even_months: 0,
      },
      revenue_projections: {
        year_1: 'Not available',
      },
      profitability_timeline: 'Not available',
      break_even_analysis: {
        break_even_point: 'Not available',
        break_even_months: 0,
      },
    });
  });
});
