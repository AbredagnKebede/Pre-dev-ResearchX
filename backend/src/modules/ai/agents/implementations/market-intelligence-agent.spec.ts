import { MarketIntelligenceAgent } from './market-intelligence-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('MarketIntelligenceAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      MarketIntelligenceAgent,
      {
        competitors: [{ name: 'Acme', market_position: 'leader' }],
        market_size: '$1B addressable market',
        growth_rate: '12% CAGR',
        market_gaps: ['Underserved SMB onboarding'],
        trends: ['AI-assisted workflows'],
        swot_analysis: {
          strengths: ['Clear niche'],
          weaknesses: ['Limited brand awareness'],
          opportunities: ['Partner channel expansion'],
          threats: ['Incumbent bundling'],
        },
      },
      'Market Intelligence Analysis',
    );
  });

  it('rejects placeholder-only output instead of manufacturing a market analysis', async () => {
    await expectAgentRejectsPlaceholderOutput(MarketIntelligenceAgent, {
      competitors: [],
      market_size: 'Not available',
      growth_rate: 'Not available',
      market_gaps: [],
      trends: [],
      swot_analysis: {
        strengths: [],
        weaknesses: [],
        opportunities: [],
        threats: [],
      },
    });
  });
});
