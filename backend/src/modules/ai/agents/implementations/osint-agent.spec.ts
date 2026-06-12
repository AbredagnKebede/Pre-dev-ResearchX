import { OsintAgent } from './osint-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('OsintAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      OsintAgent,
      {
        ip_analysis: {
          patent_landscape_summary:
            'Comparable workflow patents cluster around retrieval and synthesis.',
          key_players: ['Acme Labs'],
          white_spaces: ['SMB workflow orchestration'],
          trademark_considerations: ['Run clearance search before launch'],
          prior_art_notes: 'Prior art exists around generic AI summaries.',
        },
        funding_opportunities: [
          {
            name: 'Startup grant',
            type: 'grant',
            amount_or_description: '$50k',
          },
        ],
        hiring_signals: {
          competitor_hiring_trends:
            'Competitors are hiring AI platform engineers.',
          skills_in_demand: ['LLM orchestration'],
          key_roles_observed: ['AI engineer'],
          implications: 'Talent competition is material.',
        },
        sentiment_analysis: {
          overall_sentiment: 'mixed',
          social_mentions_summary: 'Positive around automation.',
        },
        competitive_intelligence: {
          competitor_activity_summary:
            'Competitors are expanding integrations.',
          market_moves: ['new AI workflow bundles'],
          key_insights: ['Partnerships are a differentiator'],
        },
      },
      'OSINT Analysis'
    );
  });

  it('rejects placeholder-only output instead of manufacturing OSINT fields', async () => {
    await expectAgentRejectsPlaceholderOutput(OsintAgent, {
      ip_analysis: {
        patent_landscape_summary: 'Not available',
        key_players: [],
        white_spaces: [],
        trademark_considerations: [],
        prior_art_notes: 'Not available',
      },
      hiring_signals: {
        competitor_hiring_trends: 'Not available',
        skills_in_demand: [],
        key_roles_observed: [],
        implications: 'Not available',
      },
      sentiment_analysis: {
        overall_sentiment: 'Not available',
        social_mentions_summary: 'Not available',
      },
    });
  });
});
