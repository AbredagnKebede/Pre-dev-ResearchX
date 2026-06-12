import { MarketingAgent } from './marketing-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('MarketingAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      MarketingAgent,
      {
        go_to_market_strategy: {
          positioning: 'AI workflow automation for SMB operators',
          target_segments: ['SMB operations teams'],
          launch_phases: [
            {
              phase: 'Beta',
              duration: '8 weeks',
              objectives: ['Validate activation'],
              tactics: ['Partner pilots'],
            },
          ],
        },
        marketing_channels: [
          {
            channel: 'Content',
            rationale: 'Search-driven demand',
            priority: 'high',
            tactics: ['SEO briefs'],
          },
        ],
        messaging_framework: {
          value_proposition: 'Reduce manual research time',
          key_messages: ['Evidence-backed planning'],
          differentiation: 'Built-in source grounding',
          tone_of_voice: 'credible',
        },
        growth_tactics: [
          {
            tactic: 'Partner webinars',
            description: 'Co-market with consultants',
            channel: 'Partnerships',
          },
        ],
        budget_allocation: { total_budget_guidance: '$20k launch budget' },
      },
      'Marketing Strategy Analysis'
    );
  });

  it('rejects placeholder-only output instead of manufacturing marketing fields', async () => {
    await expectAgentRejectsPlaceholderOutput(MarketingAgent, {
      go_to_market_strategy: {
        positioning: 'Not available',
        target_segments: [],
      },
      marketing_channels: [],
      messaging_framework: {
        value_proposition: 'Not available',
        key_messages: [],
        differentiation: 'Not available',
        tone_of_voice: 'Not available',
      },
      budget_allocation: { total_budget_guidance: 'Not available' },
    });
  });
});
